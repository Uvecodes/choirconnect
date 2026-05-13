'use strict';

/**
 * paymentController.js
 * Flutterwave payment integration — recurring subscriptions.
 *
 * Routes:
 *   POST /api/payments/initiate          — create payment link (auth)
 *   POST /api/payments/webhook           — Flutterwave webhook (public, hash-verified)
 *   GET  /api/payments/status            — current user's subscription status (auth)
 *   POST /api/payments/cancel            — cancel active subscription (auth)
 *
 * Plans are defined in PLAN_MAP; amounts are in the smallest currency unit
 * (kobo for NGN, pesewas for GHS).
 *
 * Flow:
 *   1. Frontend calls /initiate → gets a Flutterwave hosted payment link
 *   2. User completes payment on Flutterwave's page
 *   3. Flutterwave POSTs to /webhook → we verify, activate subscription
 *   4. Frontend checks /status to gate premium features
 */

const crypto        = require('crypto');
const { supabaseAdmin } = require('../config/supabase');
const { sendSuccess, sendError } = require('../utils/apiResponse');

// ─── Plan catalogue ───────────────────────────────────────────────────────────
// Amounts in minor units (kobo / pesewas). Display names for invoice.

const PLAN_MAP = {
  NGN_500:  { currency: 'NGN', amount: 50000,  label: 'Supporter (₦500/mo)'  },
  NGN_1000: { currency: 'NGN', amount: 100000, label: 'Patron (₦1,000/mo)'   },
  NGN_2500: { currency: 'NGN', amount: 250000, label: 'Champion (₦2,500/mo)' },
  NGN_5000: { currency: 'NGN', amount: 500000, label: 'Maestro (₦5,000/mo)'  },
  GHS_20:   { currency: 'GHS', amount: 2000,   label: 'Supporter (₵20/mo)'   },
  GHS_50:   { currency: 'GHS', amount: 5000,   label: 'Patron (₵50/mo)'      },
  GHS_100:  { currency: 'GHS', amount: 10000,  label: 'Champion (₵100/mo)'   },
  GHS_200:  { currency: 'GHS', amount: 20000,  label: 'Maestro (₵200/mo)'    },
};

// ─── Flutterwave API helper ───────────────────────────────────────────────────

const FLW_BASE = 'https://api.flutterwave.com/v3';

async function flwRequest(method, path, body) {
  const secret = process.env.FLUTTERWAVE_SECRET_KEY;
  if (!secret || secret.startsWith('FLWSECK_TEST-changeme')) {
    throw new Error('FLUTTERWAVE_SECRET_KEY is not configured.');
  }
  const res = await fetch(`${FLW_BASE}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${secret}`,
      'Content-Type':  'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
}

// ─── Webhook signature verification ──────────────────────────────────────────

function verifyWebhookSignature(req) {
  const hash   = process.env.FLUTTERWAVE_WEBHOOK_HASH;
  const header = req.headers['verif-hash'];
  if (!hash || !header) return false;
  return crypto.timingSafeEqual(Buffer.from(header), Buffer.from(hash));
}

// =============================================================================
// POST /api/payments/initiate  { plan_key }
// =============================================================================
async function initiatePayment(req, res) {
  try {
    const userId  = req.user.id;
    const { plan_key } = req.body;

    const plan = PLAN_MAP[plan_key];
    if (!plan) {
      return sendError(res, `Invalid plan. Valid options: ${Object.keys(PLAN_MAP).join(', ')}.`, 422);
    }

    // Check for existing active subscription
    const { data: active } = await supabaseAdmin
      .from('subscriptions')
      .select('id, plan_key, expires_at')
      .eq('user_id', userId)
      .eq('status', 'active')
      .maybeSingle();

    if (active) {
      return sendError(res,
        `You already have an active ${active.plan_key} subscription.`, 409);
    }

    // Fetch user profile for Flutterwave customer data
    const { data: profile } = await supabaseAdmin
      .from('profiles').select('username, full_name').eq('id', userId).single();

    const { data: authUser } = await supabaseAdmin.auth.admin.getUserById(userId);
    const email = authUser?.user?.email ?? `user_${userId.slice(0, 8)}@choirconnect.app`;

    // Generate idempotency reference
    const txRef = `CC-${plan_key}-${userId.slice(0, 8)}-${Date.now()}`;

    // Create pending subscription record
    const { data: sub, error: subErr } = await supabaseAdmin
      .from('subscriptions')
      .insert({
        user_id:      userId,
        plan_key,
        currency:     plan.currency,
        amount_minor: plan.amount,
        status:       'pending',
        flw_tx_ref:   txRef,
      })
      .select('id')
      .single();

    if (subErr || !sub) {
      console.error('[initiatePayment] DB insert error:', subErr?.message);
      return sendError(res, 'Failed to create subscription record.', 500);
    }

    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';

    // Build Flutterwave standard payment link
    const payload = {
      tx_ref:         txRef,
      amount:         plan.amount / 100, // Flutterwave expects major units
      currency:       plan.currency,
      redirect_url:   `${frontendUrl}/pages/support.html?payment=success&ref=${txRef}`,
      payment_type:   'card',
      customer: {
        email,
        name:  profile?.full_name || profile?.username || 'ChoirConnect User',
      },
      customizations: {
        title:       'ChoirConnect Subscription',
        description: plan.label,
        logo:        `${frontendUrl}/assets/icons/icon.svg`,
      },
      meta: {
        user_id:   userId,
        plan_key,
        sub_id:    sub.id,
      },
    };

    const flwRes = await flwRequest('POST', '/payments', payload);
    if (flwRes.status !== 'success') {
      console.error('[initiatePayment] Flutterwave error:', flwRes);
      return sendError(res, flwRes.message || 'Payment initiation failed.', 502);
    }

    return sendSuccess(res, {
      payment_link: flwRes.data.link,
      tx_ref:       txRef,
      plan:         { key: plan_key, label: plan.label, currency: plan.currency, amount: plan.amount / 100 },
    }, 'Payment link created.');
  } catch (err) {
    console.error('[initiatePayment] Error:', err.message);
    return sendError(res, 'Failed to initiate payment.', 500);
  }
}

// =============================================================================
// POST /api/payments/webhook  (Flutterwave calls this)
// =============================================================================
async function handleWebhook(req, res) {
  // Always return 200 first (Flutterwave retries if we take too long)
  if (!verifyWebhookSignature(req)) {
    console.warn('[webhook] Invalid signature — possible spoofed request.');
    return res.status(401).json({ success: false, message: 'Invalid signature.' });
  }

  const event = req.body;
  console.log('[webhook] Received event:', event?.event, event?.data?.tx_ref);

  try {
    if (event.event === 'charge.completed' && event.data?.status === 'successful') {
      const { tx_ref, id: flwTxId } = event.data;

      // Verify the transaction with Flutterwave API (never trust webhook data alone)
      const verifyRes = await flwRequest('GET', `/transactions/${flwTxId}/verify`);

      if (verifyRes.status !== 'success' || verifyRes.data?.status !== 'successful') {
        console.warn('[webhook] Transaction verification failed:', tx_ref);
        return res.status(200).json({ received: true });
      }

      const verified = verifyRes.data;

      // Activate the pending subscription
      const { error } = await supabaseAdmin
        .from('subscriptions')
        .update({
          status:    'active',
          flw_tx_id: String(flwTxId),
          starts_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 31 * 24 * 60 * 60 * 1000).toISOString(), // +31 days
        })
        .eq('flw_tx_ref', tx_ref)
        .eq('status', 'pending');

      if (error) {
        console.error('[webhook] DB update error:', error.message);
      } else {
        console.log('[webhook] Subscription activated for tx_ref:', tx_ref);
      }
    }

    if (event.event === 'subscription.cancelled') {
      const { tx_ref } = event.data ?? {};
      if (tx_ref) {
        await supabaseAdmin
          .from('subscriptions')
          .update({ status: 'cancelled' })
          .eq('flw_tx_ref', tx_ref);
      }
    }
  } catch (err) {
    console.error('[webhook] Processing error:', err.message);
  }

  return res.status(200).json({ received: true });
}

// =============================================================================
// GET /api/payments/status
// =============================================================================
async function getSubscriptionStatus(req, res) {
  try {
    const userId = req.user.id;

    const { data: sub } = await supabaseAdmin
      .from('subscriptions')
      .select('id, plan_key, currency, amount_minor, status, starts_at, expires_at, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const isActive = sub?.status === 'active' &&
      (!sub.expires_at || new Date(sub.expires_at) > new Date());

    return sendSuccess(res, {
      has_subscription: !!sub,
      is_active:        isActive,
      subscription:     sub ?? null,
    }, 'Subscription status retrieved.');
  } catch (err) {
    console.error('[getSubscriptionStatus] Error:', err.message);
    return sendError(res, 'Failed to retrieve subscription status.', 500);
  }
}

// =============================================================================
// POST /api/payments/cancel
// =============================================================================
async function cancelSubscription(req, res) {
  try {
    const userId = req.user.id;

    const { data: sub } = await supabaseAdmin
      .from('subscriptions')
      .select('id, status, flw_subscription_token')
      .eq('user_id', userId)
      .eq('status', 'active')
      .maybeSingle();

    if (!sub) return sendError(res, 'No active subscription to cancel.', 404);

    // Cancel on Flutterwave if we have the subscription token
    if (sub.flw_subscription_token) {
      try {
        await flwRequest('PUT', `/subscriptions/${sub.flw_subscription_token}/cancel`);
      } catch (flwErr) {
        console.warn('[cancelSubscription] Flutterwave cancel failed:', flwErr.message);
      }
    }

    await supabaseAdmin
      .from('subscriptions')
      .update({ status: 'cancelled' })
      .eq('id', sub.id);

    return sendSuccess(res, null, 'Subscription cancelled. Access continues until the period ends.');
  } catch (err) {
    console.error('[cancelSubscription] Error:', err.message);
    return sendError(res, 'Failed to cancel subscription.', 500);
  }
}

module.exports = { initiatePayment, handleWebhook, getSubscriptionStatus, cancelSubscription };
