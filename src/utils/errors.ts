export class AppError extends Error {
  constructor(
    public statusCode: number,
    public message: string,
    public code?: string
  ) {
    super(message)
    this.name = 'AppError'
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Resource not found') {
    super(404, message, 'NOT_FOUND')
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Unauthorized') {
    super(401, message, 'UNAUTHORIZED')
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Forbidden') {
    super(403, message, 'FORBIDDEN')
  }
}

export class BadRequestError extends AppError {
  constructor(message = 'Bad request') {
    super(400, message, 'BAD_REQUEST')
  }
}

export class ConflictError extends AppError {
  constructor(message = 'Conflict') {
    super(409, message, 'CONFLICT')
  }
}

export class TooManyRequestsError extends AppError {
  constructor(message = 'Too many requests') {
    super(429, message, 'TOO_MANY_REQUESTS')
  }
}

export class SoftLockedError extends AppError {
  constructor(message = 'Account is in grace period. Please upgrade to continue.') {
    super(402, message, 'SOFT_LOCKED')
  }
}

export class SuspendedError extends AppError {
  constructor(message = 'Account suspended. Please upgrade to access your data.') {
    super(402, message, 'SUSPENDED')
  }
}

export class BadGatewayError extends AppError {
  constructor(message = 'Bad gateway') {
    super(502, message, 'BAD_GATEWAY')
  }
}