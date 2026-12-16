const QUEUE = 'appointment.doctor-leave';
const eligible = ['CONFIRMED', 'PENDING'];

function createDoctorLeaveHandler(db) {
  const appointments = db.collection('appointments');
  const notifications = db.collection('notifications');
  const events = db.collection('processed_events');

  async function mark(appointment, event) {
    await appointments.updateOne({
      _id: appointment._id, status: { $in: eligible }, leaveEventIds: { $ne: event.eventId }
    }, {
      $set: { needsAction: true, updatedAt: new Date() },
      $addToSet: { leaveEventIds: event.eventId },
      $push: { history: {
        from: appointment.status, to: appointment.status, by: 'appointment-worker', role: 'SYSTEM',
        at: new Date(), note: 'Bác sĩ nghỉ đột xuất, cần xử lý lịch hẹn.'
      } }
    });
    if (!await appointments.findOne({ _id: appointment._id, leaveEventIds: event.eventId })) return;
    const key = event.eventId + ':' + appointment._id;
    await notifications.updateOne({ key }, { $setOnInsert: {
      key, patientId: appointment.patientId, appointmentId: String(appointment._id), type: 'DOCTOR_LEAVE',
      message: 'Bác sĩ nghỉ đột xuất. Phòng khám sẽ liên hệ để sắp xếp lịch hẹn.',
      read: false, createdAt: new Date()
    } }, { upsert: true });
  }

  async function handle(event) {
    const { eventId, payload, type } = event || {};
    const from = new Date(payload?.from);
    const to = new Date(payload?.to);
    if (type !== 'DOCTOR_LEAVE' || typeof eventId !== 'string' || !eventId ||
        typeof payload?.doctorId !== 'string' || typeof payload?.from !== 'string' ||
        typeof payload?.to !== 'string' || !(from < to)) throw new Error('Invalid DOCTOR_LEAVE event');
    const stored = await events.findOneAndUpdate({ eventId }, { $setOnInsert: {
      eventId, doctorId: payload.doctorId, from, to
    } }, { upsert: true, returnDocument: 'after' });
    if (stored.processedAt) return;
    const affected = appointments.find({
      doctorId: stored.doctorId, startAt: { $gte: stored.from, $lt: stored.to },
      $or: [{ status: { $in: eligible } }, { leaveEventIds: eventId }]
    });
    for await (const appointment of affected) await mark(appointment, stored);
    await events.updateOne({ eventId }, { $set: { processedAt: new Date() } });
  }

  async function checkConfirmed(appointment) {
    // A leave can arrive while the held slot's range is still unknown to Appointment.
    const overlapping = events.find({
      doctorId: appointment.doctorId, from: { $lte: appointment.startAt }, to: { $gt: appointment.startAt }
    });
    for await (const event of overlapping) await mark(appointment, event);
    await appointments.updateOne({ _id: appointment._id }, { $unset: { leaveCheckPending: '' } });
  }

  return { handle, checkConfirmed };
}

module.exports = { QUEUE, createDoctorLeaveHandler };
