
/** Auth routes: register, login, and "who am I". */

import { Router } from 'express';
import { z } from 'zod';
import { one } from '../db.js';
import {
  hashPassword,
  requireAuth,
  signToken,
  verifyPassword,
  type AuthUser,
} from '../lib/auth.js';
import { asyncHandler, parseBody } from '../lib/http.js';

export const authRouter = Router();

/**
 * Public registration schema.
 *
 * IMPORTANT:
 * Public users cannot select or request Admin privileges.
 * Admin accounts must be provisioned or approved through
 * a trusted internal process.
 */
const registerSchema = z.object({
  name: z.string().trim().min(1).max(80),

  email: z.string().trim().toLowerCase().email(),

  password: z.string().min(6).max(200),

  // Users must consent to notifications when registering.
  notificationsConsent: z.literal(true, {
    errorMap: () => ({
      message: 'You must agree to receive notifications to sign up.',
    }),
  }),

  // Public registration only permits standard user accounts.
  // Submitting "admin" will fail schema validation.
  role: z.literal('user').default('user'),

  // Organization is not assigned through public registration.
  organization: z.string().trim().max(160).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
});

/**
 * Return only public user information.
 * Never expose password hashes or other internal fields.
 */
function publicUser(row: any) {
  if (!row) {
    throw new Error('User record was not found.');
  }

  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    organization: row.organization ?? null,
    notifications_consent: !!row.notifications_consent,
    created_at: row.created_at,
  };
}

/**
 * PUBLIC REGISTRATION
 *
 * Every account created through this endpoint receives:
 * - role = 'user'
 * - organization = NULL
 *
 * Admin privileges must never be self-assigned through
 * this public endpoint.
 */
authRouter.post(
  '/register',
  asyncHandler(async (req, res) => {
    const data = parseBody(registerSchema, req, res);
    if (!data) return;

    // Check whether this email is already registered.
    const existing = await one(
      'SELECT id FROM users WHERE email = $1',
      [data.email],
    );

    if (existing) {
      return res.status(409).json({
        error: 'Email already registered',
      });
    }

    // Hash the password before storing it.
    const hash = await hashPassword(data.password);

    // Force standard user privileges regardless of submitted data.
    const row = await one(
      `INSERT INTO users (
        name,
        email,
        password,
        role,
        organization,
        notifications_consent
      )
      VALUES ($1, $2, $3, 'user', NULL, true)
      RETURNING *`,
      [data.name, data.email, hash],
    );

    const user = publicUser(row);

    const token = signToken({
      id: user.id,
      email: user.email,
      role: user.role,
    } as AuthUser);

    return res.status(201).json({
      token,
      user,
    });
  }),
);

/**
 * LOGIN
 *
 * Existing Admin accounts can still log in using their
 * database-assigned role.
 */
authRouter.post(
  '/login',
  asyncHandler(async (req, res) => {
    const data = parseBody(loginSchema, req, res);
    if (!data) return;

    const row: any = await one(
      'SELECT * FROM users WHERE email = $1',
      [data.email],
    );

    // Use the same response for an unknown email or incorrect password.
    if (!row || !(await verifyPassword(data.password, row.password))) {
      return res.status(401).json({
        error: 'Invalid email or password',
      });
    }

    const user = publicUser(row);

    const token = signToken({
      id: user.id,
      email: user.email,
      role: user.role,
    } as AuthUser);

    return res.json({
      token,
      user,
    });
  }),
);

/**
 * CURRENT USER
 *
 * Returns the authenticated user's public profile.
 */
authRouter.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const row = await one(
      'SELECT * FROM users WHERE id = $1',
      [req.user!.id],
    );

    if (!row) {
      return res.status(404).json({
        error: 'User not found',
      });
    }

    return res.json(publicUser(row));
  }),
);
