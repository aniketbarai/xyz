import {
  getClients,
  saveClient,
  updateClient,
  deleteClient,
} from '../services/driveStorage.service.js';

function identity(req) {
  // Ownership always comes from the verified server-side session.
  return req.session.user;
}

/** GET /api/clients — every client for the authenticated Google account. */
export async function listClients(req, res, next) {
  try {
    const result = await getClients(req.session.tokens.access_token, identity(req));
    return res.json(result);
  } catch (error) {
    return next(error);
  }
}

/** POST /api/clients — create a client. */
export async function createClientHandler(req, res, next) {
  try {
    const result = await saveClient(req.session.tokens.access_token, identity(req), req.body);
    return res.status(201).json(result);
  } catch (error) {
    return next(error);
  }
}

/** PUT /api/clients/:id — update a client owned by this account. */
export async function updateClientHandler(req, res, next) {
  try {
    const result = await updateClient(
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

/** DELETE /api/clients/:id */
export async function deleteClientHandler(req, res, next) {
  try {
    const result = await deleteClient(
      req.session.tokens.access_token,
      identity(req),
      req.params.id,
    );
    return res.json({ success: true, ...result });
  } catch (error) {
    return next(error);
  }
}
