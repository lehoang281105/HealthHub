const { AppError } = require('../../shared/errors');

const edges = {
  PENDING: ['CONFIRMED', 'FAILED'],
  CONFIRMED: ['CHECKED_IN', 'CANCELLING', 'NO_SHOW'],
  CHECKED_IN: ['IN_PROGRESS'],
  IN_PROGRESS: ['COMPLETED'],
  CANCELLING: ['CANCELLED']
};

function createTransition(appointments) {
  return async function transition(id, from, to, actor, extra = {}, note) {
    const conflict = () => new AppError(409, 'INVALID_STATE_TRANSITION', 'Trạng thái lịch hẹn không hợp lệ');
    if (!edges[from]?.includes(to)) throw conflict();
    const at = new Date();
    const history = { from, to, by: actor.id, role: actor.role, at };
    if (note) history.note = note;
    const filter = { _id: id, status: from };
    if (actor.role === 'DOCTOR') filter.doctorId = actor.subjectId;
    if (actor.role === 'PATIENT') filter.patientId = actor.subjectId;
    const updated = await appointments.findOneAndUpdate(filter, {
      $set: { ...extra, updatedAt: at, status: to }, $push: { history }
    }, { returnDocument: 'after' });
    if (!updated) throw conflict();
    return updated;
  };
}
module.exports = { createTransition, edges };
