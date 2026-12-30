import {
  getRecords,
  createRecord,
  updateRecord,
  deleteRecord,
} from '../services/records.service.js';

function identity(req) {
  return req.session.user;
}

/** GET /api/records */
export async function listRecords(req, res, next) {
  try {
    const result = await getRecords(req.session.tokens.access_token, identity(req));
    return res.json(result);
  } catch (error) {
    return next(error);
  }
}

/** POST /api/records */
export async function createRecordHandler(req, res, next) {
  try {
    const result = await createRecord(req.session.tokens.access_token, identity(req), req.body);
    return res.status(201).json(result);
  } catch (error) {
    return next(error);
  }
}

/** PUT /api/records/:id */
export async function updateRecordHandler(req, res, next) {
  try {
    const result = await updateRecord(
      req.session.tokens.access_token,
      identity(req),
      req.params.id,
      req.body,
    );
    return res.json(result);
  } catch (error) {
    return next(error);
  }
}

/** DELETE /api/records/:id */
export async function deleteRecordHandler(req, res, next) {
  try {
    const result = await deleteRecord(
      req.session.tokens.access_token,
      identity(req),
      req.params.id,
    );
    return res.json({ success: true, ...result });
  } catch (error) {
    return next(error);
  }
}
