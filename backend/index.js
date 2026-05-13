'use strict';

require('dotenv').config();

const express      = require('express');
const cookieParser = require('cookie-parser');
const helmet       = require('helmet');
const cors         = require('cors');
const morgan       = require('morgan');
const rateLimit = require('express-rate-limit');
const { v4: uuidv4 } = require('uuid');

// ─── Validate critical env vars at startup ────────────────────────────────────
const REQUIRED_ENV = [
  'SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'FRONTEND_ORIGIN',
];
for (const key of REQUIRED_ENV) {
  if (!process.env[key]) {
    console.error(`[startup] Missing required environment variable: ${key}`);
    process.exit(1);
  }
}

const app = express();
const PORT = process.env.PORT || 5000;
const IS_PROD = process.env.NODE_ENV === 'production';

// ─── Remove X-Powered-By (info disclosure) ──────────────────────────────────────
app.disable('x-powered-by');

// ─── X-Request-ID for tracing ─────────────────────────────────────────────────
app.use((req, _res, next) => {
  req.id = req.headers['x-request-id'] || uuidv4();
  next();
});

// ─── Security headers (helmet) ──────────────────────────────────────────────────
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'https:'],
        connectSrc: ["'self'", process.env.SUPABASE_URL || 'https://*.supabase.co'],
        fontSrc: ["'self'"],
        objectSrc: ["'none'"],
        mediaSrc: ["'self'"],
        frameSrc: ["'none'"],
      },
    },
    hsts: {
      maxAge: 31536000,
      includeSubDomains: true,
      preload: true,
    },
    noSniff: true,
    frameguard: { action: 'deny' },
    xssFilter: true,
  })
);

// ─── CORS ─────────────────────────────────────────────────────────────────────
const ALLOWED_ORIGINS = process.env.FRONTEND_ORIGIN.split(',').map((o) => o.trim());

app.use(
  cors({
    origin(origin, callback) {
      if (!origin && !IS_PROD) return callback(null, true);
      if (ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
      callback(new Error(`CORS: origin '${origin}' not allowed`));
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-ID', 'Cookie'],
    credentials: true,
  })
);

// ─── Cookie parser ────────────────────────────────────────────────────────────
app.use(cookieParser());

// ─── Body parsers ─────────────────────────────────────────────────────────────
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// ─── HTTP request logging ─────────────────────────────────────────────────────
morgan.token('request-id', (req) => req.id || '-');
app.use(morgan(IS_PROD ? 'combined' : ':method :url :status :response-time ms - :request-id'));

// ─── Global rate limiter: 100 req / 15 min ────────────────────────────────────
const globalLimiter = rateLimit({
  windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
  max: Number(process.env.RATE_LIMIT_MAX) || 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests. Please try again later.' },
});
app.use(globalLimiter);

// ─── Route-specific rate limiters (imported and applied by route modules) ──────
app.use('/api/auth', require('./routes/authRoutes'));
app.use('/api/auth/2fa', require('./routes/twoFARoutes'));
app.use('/api/scripts', require('./routes/scriptRoutes'));
app.use('/api/users', require('./routes/userRoutes'));
app.use('/api/notifications', require('./routes/notificationRoutes'));
app.use('/api/payments', require('./routes/paymentRoutes'));
app.use('/api/contact', require('./routes/contactRoutes'));

// GET / — API server info
app.get('/', (_req, res) => {
  res.json({
    message: 'ChoirVault API Server',
    docs:    '/api',
    health:  '/api/health',
  });
});

// GET /api/health — readiness check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ─── 404 handler ─────────────────────────────────────────────────────────────
app.use((_req, res) => {
  res.status(404).json({ success: false, message: 'Route not found' });
});

// ─── Global error handler ──────────────────────────────────────────────────────
// NEVER expose stack traces in production. Log fully, return generic to client.
app.use((err, req, res, _next) => {
  const requestId = req.id || '-';

  // Log full error internally (including stack in dev)
  console.error(`[error] ${requestId}`, err?.stack || err);

  // CORS errors → 403
  if (err.message?.startsWith('CORS:')) {
    return res.status(403).json({ success: false, message: 'Forbidden' });
  }

  // Map known error types to status codes
  const statusMap = {
    400: 400,
    401: 401,
    403: 403,
    404: 404,
    409: 409,
    422: 422,
    429: 429,
    500: 500,
  };

  const status = statusMap[err.status] ?? statusMap[err.statusCode] ?? 500;
  const safeMessage =
    IS_PROD && status === 500
      ? 'Internal server error'
      : (err.message || 'Internal server error');

  const body = { success: false, message: safeMessage };
  if (!IS_PROD && err.stack) body.error = err.stack;

  return res.status(status).json(body);
});

// ─── Start ────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`[server] ChoirConnect API listening on port ${PORT} (${process.env.NODE_ENV || 'development'})`);
});

module.exports = app;
