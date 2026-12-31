import {
  getLeads,
  saveLead,
  updateLead,
  deleteLead,
} from '../services/driveStorage.service.js';

function identity(req) {
  // Ownership always comes from the verified server-side session.
  return req.session.user;
}

/** GET /api/leads — every lead for the authenticated Google account. */
export async function listLeads(req, res, next) {
  try {
    const result = await getLeads(req.session.tokens.access_token, identity(req));
    return res.json(result);
  } catch (error) {
    return next(error);
  }
}

/** POST /api/leads — create a lead. */
export async function createLeadHandler(req, res, next) {
  try {
    const result = await saveLead(req.session.tokens.access_token, identity(req), req.body);
    return res.status(201).json(result);
  } catch (error) {
    return next(error);
  }
}

/** PUT /api/leads/:id — update a lead owned by this account. */
export async function updateLeadHandler(req, res, next) {
  try {
    const result = await updateLead(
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

/** DELETE /api/leads/:id */
export async function deleteLeadHandler(req, res, next) {
  try {
    const result = await deleteLead(
      req.session.tokens.access_token,
      identity(req),
      req.params.id,
    );
    return res.json({ success: true, ...result });
  } catch (error) {
    return next(error);
  }
}
