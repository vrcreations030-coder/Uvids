-- Seed the recognized platform catalog only. No provider is enabled by this seed.
INSERT OR IGNORE INTO platform_registry (id, display_name, status, created_at, updated_at)
VALUES
  ('youtube', 'YouTube', 'catalogued', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z'),
  ('instagram', 'Instagram', 'catalogued', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z'),
  ('tiktok', 'TikTok', 'catalogued', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z'),
  ('facebook', 'Facebook', 'catalogued', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z'),
  ('vimeo', 'Vimeo', 'catalogued', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z'),
  ('x', 'X', 'catalogued', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z'),
  ('reddit', 'Reddit', 'catalogued', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z'),
  ('twitch', 'Twitch', 'catalogued', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z'),
  ('dailymotion', 'Dailymotion', 'catalogued', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z'),
  ('soundcloud', 'SoundCloud', 'catalogued', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z'),
  ('pinterest', 'Pinterest', 'catalogued', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z'),
  ('linkedin', 'LinkedIn', 'catalogued', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z'),
  ('snapchat', 'Snapchat', 'catalogued', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z'),
  ('rumble', 'Rumble', 'catalogued', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z'),
  ('kick', 'Kick', 'catalogued', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z'),
  ('bandcamp', 'Bandcamp', 'catalogued', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z'),
  ('mixcloud', 'Mixcloud', 'catalogued', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z'),
  ('threads', 'Threads', 'catalogued', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z'),
  ('tumblr', 'Tumblr', 'catalogued', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z'),
  ('bilibili', 'Bilibili', 'catalogued', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z'),
  ('odysee', 'Odysee', 'catalogued', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z');

CREATE INDEX IF NOT EXISTS idx_platform_registry_status
  ON platform_registry(status, display_name);
