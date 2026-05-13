/**
 * ChoirVault — Frontend Configuration
 *
 * This is the ONLY file you need to edit when changing environments.
 * Set API_BASE to wherever your Express backend is running:
 *
 *   Development : http://localhost:5000
 *   Production  : https://api.yourdomain.com   (or your deployed backend URL)
 */

window.CV_CONFIG = {
  apiBase: 'https://gcklef.onrender.com',

  
  // Monthly recurring payment plan IDs.
  // Create plans in: Flutterwave Dashboard → Payment Plans
  // Each entry maps amount → plan ID for that currency.
  flutterwavePlans: {
    NGN: {
      500:  'plan_REPLACE_NGN_500',
      1000: 'plan_REPLACE_NGN_1000',
      2500: 'plan_REPLACE_NGN_2500',
      5000: 'plan_REPLACE_NGN_5000',
    },
    GHS: {
      20:  'plan_REPLACE_GHS_20',
      50:  'plan_REPLACE_GHS_50',
      100: 'plan_REPLACE_GHS_100',
      200: 'plan_REPLACE_GHS_200',
    },
  },
};
