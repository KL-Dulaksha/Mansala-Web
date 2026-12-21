/* =====================================================================
   MANSALA — SUPABASE PUBLIC CONFIGURATION
   Only the public project URL and publishable key belong here.
   NEVER place a service_role or secret key in frontend code!
   ===================================================================== */
(function () {
  const SUPABASE_URL = 'https://nspswifehjncpeuxpgig.supabase.co';
  const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_9jqaP8JPPWKLJ7L31EOHfQ_Aal0LvIt';

  window.MANSALA_SUPABASE_CONFIG = {
    url: SUPABASE_URL,
    publishableKey: SUPABASE_PUBLISHABLE_KEY
  };

  if (window.supabase && typeof window.supabase.createClient === 'function') {
    window.mansalaSupabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    });
  } else {
    console.error('[Mansala] @supabase/supabase-js SDK did not load before js/supabase-config.js');
  }
})();
