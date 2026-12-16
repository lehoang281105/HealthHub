const { AppError, DependencyError, E } = require('../../shared/errors');
const { newId } = require('../../shared/db');
const { call } = require('../../shared/http');
const { createDoctorLeaveHandler } = require('./doctor-leave');

const edges = {
  PENDING: ['CONFIRMED', 'FAILED'],
  CONFIRMED: ['CHECKED_IN', 'CANCELLING', 'NO_SHOW'],
  CHECKED_IN: ['IN_PROGRESS'],
  IN_PROGRESS: ['COMPLETED'],
  CANCELLING: ['CANCELLED']
};

const system = { id: 'appointment-worker', role: 'SYSTEM' };
const invalidTransition = () => E.conflict('INVALID_STATE_TRANSITION', 'Trạng thái lịch hẹn không hợp lệ');
const resilienceEnabled = () => process.env.RESILIENCE !== 'off';
const messages = {
  CONFIRMED: ['APPOINTMENT_CONFIRMED', 'Lịch hẹn đã được xác nhận.'],
  CANCELLED: ['APPOINTMENT_CANCELLED', 'Lịch hẹn đã được hủy.'],
  FAILED: ['APPOINTMENT_FAILED', 'Không thể xác nhận lịch hẹn.']
};

function createTransition(appointments) {
  return async function transition(id, from, to, actor, extra = {}, note) {
    if (!edges[from]?.includes(to)) throw invalidTransition();
    const at = new Date();
    const history = { from, to, by: actor.id, role: actor.role, at };
    if (note) history.note = note;
    const filter = { _id: id, status: from };
    if (actor.role === 'DOCTOR') filter.doctorId = actor.subjectId;
    if (actor.role === 'PATIENT') filter.patientId = actor.subjectId;
    const update = { $set: { ...extra, updatedAt: at, status: to }, $push: { history } };
    if (messages[to]) update.$addToSet = { pendingNotifications: to };
    const updated = await appointments.findOneAndUpdate(filter, update, { returnDocument: 'after' });
    if (!updated) throw invalidTransition();
    return updated;
  };
}

function slotInfo(slot) {
  return { doctorId: slot.doctorId, startAt: new Date(slot.startAt), endAt: new Date(slot.endAt) };
}

function createSaga(db, logger = console) {
  const appointments = db.collection('appointments');
  const notifications = db.collection('notifications');
  const transition = createTransition(appointments);
  const leaves = createDoctorLeaveHandler(db);

  function slots(path, breaker, { body, correlationId, retries } = {}) {
    return call(process.env.SCHEDULING_SERVICE_URL, '/internal/slots/' + path, {
      service: 'scheduling-service', breaker: 'scheduling:' + breaker,
      method: body ? 'POST' : 'GET', body, correlationId, retries
    });
  }

  async function flushNotifications(appointment) {
    for (const status of appointment.pendingNotifications || []) {
      const [type, message] = messages[status];
      const key = type + ':' + appointment._id;
      await notifications.updateOne({ key }, { $setOnInsert: {
        key, appointmentId: String(appointment._id), patientId: appointment.patientId,
        type, message, read: false, createdAt: new Date()
      } }, { upsert: true });
      await appointments.updateOne({ _id: appointment._id }, { $pull: { pendingNotifications: status } });
    }
  }

  async function move(appointment, to, actor, extra, note) {
    const updated = await transition(appointment._id, appointment.status, to, actor, extra, note);
    try {
      await flushNotifications(updated);
      if (updated.leaveCheckPending) await leaves.checkConfirmed(updated);
    } catch (err) {
      logger.error({ err }, 'Appointment notification will be retried');
    }
    return updated;
  }

  function confirm(appointment, actor, slot) {
    return move(appointment, 'CONFIRMED', actor, { ...slotInfo(slot), sagaStep: 'DONE', leaveCheckPending: true });
  }

  function replay(existing, input) {
    if (existing.patientId !== input.patientId || existing.slotId !== input.slotId || (existing.reason || '') !== (input.reason || '')) {
      throw E.conflict('IDEMPOTENCY_KEY_REUSED', 'Idempotency-Key đã dùng cho yêu cầu khác');
    }
    if (existing.failureStatus) {
      const error = new AppError(existing.failureStatus, existing.failureReason, existing.failureMessage, existing.failureDetails);
      error.idempotentReplay = true;
      throw error;
    }
    return { appointment: existing, status: ['PENDING', 'FAILED'].includes(existing.status) ? 202 : 201, replay: true };
  }

  async function book(input, actor, correlationId) {
    const idempotencyKey = actor.id + ':' + input.key;
    const existing = await appointments.findOne({ idempotencyKey });
    if (existing) return replay(existing, input);
    const now = new Date();
    let appointment = {
      _id: newId(), idempotencyKey, patientId: input.patientId, slotId: input.slotId,
      ...(input.reason && { reason: input.reason }), status: 'PENDING', sagaStep: 'CHECK_PATIENT',
      reconcileAt: new Date(+now + 30000), correlationId, needsAction: false,
      createdAt: now, updatedAt: now,
      history: [{ from: null, to: 'PENDING', by: actor.id, role: actor.role, at: now }]
    };
    try {
      await appointments.insertOne(appointment);
    } catch (err) {
      if (err.code !== 11000) throw err;
      const winner = await appointments.findOne({ idempotencyKey });
      if (!winner) throw err;
      return replay(winner, input);
    }
    async function fail(err) {
      await move(appointment, 'FAILED', actor, {
        sagaStep: 'DONE', failureReason: err.code, failureStatus: err.status, failureMessage: err.message,
        ...(err.details !== undefined && { failureDetails: err.details })
      });
      throw err;
    }
    try {
      const patient = await call(process.env.PATIENT_SERVICE_URL, '/internal/patients/' + input.patientId, {
        service: 'patient-service', breaker: 'patient:lookup', timeoutMs: 1000, correlationId
      });
      if (patient.status !== 'ACTIVE') throw E.unprocessable('PATIENT_INACTIVE', 'Bệnh nhân không hoạt động');
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      return fail(err);
    }

    const holdDeadline = new Date(Date.now() + (Number(process.env.HOLD_DEADLINE_MS) || 8000));
    appointment = await appointments.findOneAndUpdate(
      { _id: appointment._id, status: 'PENDING', sagaStep: 'CHECK_PATIENT' },
      { $set: { sagaStep: 'HOLD_SLOT', holdDeadline, reconcileAt: new Date(+holdDeadline + 1000) } },
      { returnDocument: 'after' }
    );
    if (!appointment) throw invalidTransition();

    let slot;
    try {
      slot = await slots(input.slotId + '/hold', 'hold', {
        correlationId,
        body: { appointmentId: appointment._id, ...(resilienceEnabled() && { deadline: holdDeadline.toISOString() }) }
      });
    } catch (err) {
      if (err instanceof DependencyError && err.sent && resilienceEnabled()) return { appointment, status: 202 };
      if (!(err instanceof AppError)) throw err;
      return fail(err);
    }
    try {
      return { appointment: await confirm(appointment, actor, slot), status: 201 };
    } catch (err) {
      if (err.code !== 'INVALID_STATE_TRANSITION') throw err;
      const latest = await appointments.findOne({ _id: appointment._id });
      if (latest.status === 'FAILED') await release(appointment, 0);
      return { appointment: latest, status: latest.status === 'CONFIRMED' ? 201 : 202 };
    }
  }

  async function release(appointment, retries) {
    try {
      await slots(appointment.slotId + '/release', 'release', {
        retries, correlationId: appointment.correlationId, body: { appointmentId: String(appointment._id) }
      });
    } catch (err) {
      // This appointment no longer owns the slot, so it has nothing to release.
      if (!['SLOT_NOT_FOUND', 'HOLD_MISMATCH'].includes(err.code)) throw err;
    }
  }

  async function cancel(appointment, actor, reason, correlationId) {
    if (appointment.status !== 'CONFIRMED') throw invalidTransition();
    if (actor.role === 'PATIENT' && !(new Date(appointment.startAt).getTime() - Date.now() >= 7200000)) {
      throw E.unprocessable('CANCEL_WINDOW_CLOSED', 'Chỉ hủy lịch trước giờ khám ít nhất 2 giờ');
    }
    if (actor.role === 'RECEPTIONIST' && !reason) throw E.unprocessable('REASON_REQUIRED', 'Lễ tân cần nhập lý do hủy');
    const cancelling = await move(appointment, 'CANCELLING', actor, {
      sagaStep: 'RELEASE_SLOT', reconcileAt: new Date(Date.now() + 5000), correlationId
    }, reason);
    try {
      await release(cancelling);
    } catch (err) {
      if (!(err instanceof DependencyError)) throw err;
      if (!resilienceEnabled()) throw err;
      return { appointment: cancelling, status: 202 };
    }
    try {
      return { appointment: await move(cancelling, 'CANCELLED', actor, { sagaStep: 'DONE' }), status: 200 };
    } catch (err) {
      if (err.code !== 'INVALID_STATE_TRANSITION') throw err;
      const latest = await appointments.findOne({ _id: cancelling._id });
      if (latest?.status !== 'CANCELLED') throw err;
      return { appointment: latest, status: 200 };
    }
  }

  async function reconcile(appointment) {
    if (appointment.status === 'CANCELLING') {
      await release(appointment, 0);
      return move(appointment, 'CANCELLED', system, { sagaStep: 'DONE' });
    }
    if (appointment.sagaStep === 'CHECK_PATIENT') {
      return move(appointment, 'FAILED', system, { sagaStep: 'DONE', failureReason: 'PATIENT_CHECK_INTERRUPTED' });
    }
    let slot;
    try {
      slot = await slots('holds/' + appointment._id, 'lookup-hold', { correlationId: appointment.correlationId, retries: 0 });
    } catch (err) {
      if (err.code !== 'HOLD_NOT_FOUND') throw err;
      await release(appointment, 0);
      return move(appointment, 'FAILED', system, { sagaStep: 'DONE', failureReason: 'HOLD_NOT_FOUND' });
    }
    return confirm(appointment, system, slot);
  }

  return { book, cancel, reconcile, flushNotifications };
}

module.exports = { createTransition, createSaga, edges, resilienceEnabled, system };
