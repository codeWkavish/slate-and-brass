/**
 * Supabase connection settings for Slate & Brass.
 *
 * Replace `url` and `anonKey` with your project's values from:
 *   Supabase Dashboard -> Project Settings -> API
 *
 * Leave them empty ('') to run in local browser-storage prototype mode.
 * Note: The Supabase anon key is safe to expose in frontend code because
 * Row Level Security (RLS) and SECURITY DEFINER RPCs enforce all permissions.
 */
(function (global) {
  'use strict';

  const CueClub = (global.CueClub = global.CueClub || {});

  CueClub.SupabaseConfig = Object.freeze({
    url: 'https://bwgbyylxwrymspeygljr.supabase.co',
    anonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJ3Z2J5eWx4d3J5bXNwZXlnbGpyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgwOTYzODcsImV4cCI6MjExMzY3MjM4N30.5lqKxdPVZaIpzujnu7IRcaRb5ntMeaeKA1qj-X16P20',
    clubSlug: 'slate-and-brass',
  });
})(window);
