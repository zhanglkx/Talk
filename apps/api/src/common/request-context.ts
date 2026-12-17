import type { Request, Response } from 'express'

export type ResponseWithRequestId = Response<unknown, { requestId: string }>

export type AuthRequest = Request & { employeeId?: string; sessionId?: string }
