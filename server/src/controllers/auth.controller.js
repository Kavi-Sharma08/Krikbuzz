import { loginUser, logoutUser, signupUser } from '../services/auth.service.js';
import { sendSuccess } from '../utils/response.js';

export async function signup(req, res) {
  const result = await signupUser(req.body);
  return sendSuccess(res, result, 201);
}

export async function login(req, res) {
  const result = await loginUser(req.body);
  return sendSuccess(res, result, 200);
}

export async function getCurrentUser(req, res) {
  return sendSuccess(res, { user: req.user }, 200);
}

export async function logout(req, res) {
  await logoutUser(req.user.id);
  return sendSuccess(res, { message: 'Logged out successfully' }, 200);
}
