import { timingSafeEqual } from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'
import { store } from '../store.js'
import type { User } from '../types.js'

export interface AuthedRequest extends Request {
  user?: User
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.header('authorization') ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : req.header('x-token')
  const user = store.userByToken(token)
  if (!user) {
    res.status(401).json({ error: 'Unauthorized' })
    return
  }
  req.user = user
  next()
}

export function requireServiceKey(header: string, secret: string | undefined) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!secret) {
      res.status(503).json({ code: 'INTEGRATION_DISABLED', error: 'This integration is disabled.' })
      return
    }
    const provided = Buffer.from(req.header(header) ?? '')
    const expected = Buffer.from(secret)
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      res.status(401).json({ code: 'UNAUTHORIZED', error: 'Unauthorized' })
      return
    }
    next()
  }
}
