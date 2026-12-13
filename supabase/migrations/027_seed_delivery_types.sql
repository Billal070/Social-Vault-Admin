-- ============================================================================
-- Migration 027: Seed the 16 verified Delivery Types
-- ============================================================================
-- Source: "Social Vault Inventory"  (182aObXpwMSwmF_kj8pMHPAUI_l3YG0020Fbiww72l8U)
-- Template: "Social Vault User Delievry Format & Ui"
--           (1pMSmW_xbFq0XYdB7nMa5tJcXc2Xo9-sU9kUzpxdO4Ig)
--
-- gid is the routing identifier; tab names are display labels only.
-- WhatsApp Page BM is explicitly Facebook. Platform is never inferred at runtime.
-- Idempotent: re-running never duplicates a mapping (unique source/template gid).
-- ============================================================================

INSERT INTO public.delivery_types
  (platform, label, source_spreadsheet_id, source_sheet_gid, template_spreadsheet_id, template_sheet_gid, column_mapping)
VALUES
  ('facebook',  'USA 00+ Friend',        '182aObXpwMSwmF_kj8pMHPAUI_l3YG0020Fbiww72l8U', 0,          '1pMSmW_xbFq0XYdB7nMa5tJcXc2Xo9-sU9kUzpxdO4Ig', 865061589,  '{}'::jsonb),
  ('facebook',  'ID + BM',               '182aObXpwMSwmF_kj8pMHPAUI_l3YG0020Fbiww72l8U', 1381960373, '1pMSmW_xbFq0XYdB7nMa5tJcXc2Xo9-sU9kUzpxdO4Ig', 1121570411, '{}'::jsonb),
  ('facebook',  'BM',                    '182aObXpwMSwmF_kj8pMHPAUI_l3YG0020Fbiww72l8U', 1837689027, '1pMSmW_xbFq0XYdB7nMa5tJcXc2Xo9-sU9kUzpxdO4Ig', 1997538676, '{}'::jsonb),
  ('twitter',   'Twitter',               '182aObXpwMSwmF_kj8pMHPAUI_l3YG0020Fbiww72l8U', 91035370,   '1pMSmW_xbFq0XYdB7nMa5tJcXc2Xo9-sU9kUzpxdO4Ig', 538368838,  '{}'::jsonb),
  ('instagram', 'Instagram',             '182aObXpwMSwmF_kj8pMHPAUI_l3YG0020Fbiww72l8U', 1244720414, '1pMSmW_xbFq0XYdB7nMa5tJcXc2Xo9-sU9kUzpxdO4Ig', 878026735,  '{}'::jsonb),
  ('gmail',     'Gmail',                 '182aObXpwMSwmF_kj8pMHPAUI_l3YG0020Fbiww72l8U', 700759211,  '1pMSmW_xbFq0XYdB7nMa5tJcXc2Xo9-sU9kUzpxdO4Ig', 304350978,  '{}'::jsonb),
  ('facebook',  'USA 30+ Friend',        '182aObXpwMSwmF_kj8pMHPAUI_l3YG0020Fbiww72l8U', 67567920,   '1pMSmW_xbFq0XYdB7nMa5tJcXc2Xo9-sU9kUzpxdO4Ig', 2096393841, '{}'::jsonb),
  ('facebook',  '1 Page 30+ Friend',     '182aObXpwMSwmF_kj8pMHPAUI_l3YG0020Fbiww72l8U', 737095805,  '1pMSmW_xbFq0XYdB7nMa5tJcXc2Xo9-sU9kUzpxdO4Ig', 644635561,  '{}'::jsonb),
  ('facebook',  '10 Page',               '182aObXpwMSwmF_kj8pMHPAUI_l3YG0020Fbiww72l8U', 1464126203, '1pMSmW_xbFq0XYdB7nMa5tJcXc2Xo9-sU9kUzpxdO4Ig', 897969623,  '{}'::jsonb),
  ('facebook',  '1 Page 00 Friend',      '182aObXpwMSwmF_kj8pMHPAUI_l3YG0020Fbiww72l8U', 1905714819, '1pMSmW_xbFq0XYdB7nMa5tJcXc2Xo9-sU9kUzpxdO4Ig', 261311060,  '{}'::jsonb),
  ('facebook',  'WhatsApp Page BM',      '182aObXpwMSwmF_kj8pMHPAUI_l3YG0020Fbiww72l8U', 984702897,  '1pMSmW_xbFq0XYdB7nMa5tJcXc2Xo9-sU9kUzpxdO4Ig', 1111,       '{}'::jsonb),
  ('facebook',  'Facebook BM',           '182aObXpwMSwmF_kj8pMHPAUI_l3YG0020Fbiww72l8U', 532276623,  '1pMSmW_xbFq0XYdB7nMa5tJcXc2Xo9-sU9kUzpxdO4Ig', 1212,       '{}'::jsonb),
  ('facebook',  '10 Page BM',            '182aObXpwMSwmF_kj8pMHPAUI_l3YG0020Fbiww72l8U', 293584283,  '1pMSmW_xbFq0XYdB7nMa5tJcXc2Xo9-sU9kUzpxdO4Ig', 1313,       '{}'::jsonb),
  ('facebook',  'BM1',                   '182aObXpwMSwmF_kj8pMHPAUI_l3YG0020Fbiww72l8U', 923895630,  '1pMSmW_xbFq0XYdB7nMa5tJcXc2Xo9-sU9kUzpxdO4Ig', 1414,       '{}'::jsonb),
  ('facebook',  'BM3',                   '182aObXpwMSwmF_kj8pMHPAUI_l3YG0020Fbiww72l8U', 1024835741, '1pMSmW_xbFq0XYdB7nMa5tJcXc2Xo9-sU9kUzpxdO4Ig', 1515,       '{}'::jsonb),
  ('facebook',  'Facebook 3Add Account',  '182aObXpwMSwmF_kj8pMHPAUI_l3YG0020Fbiww72l8U', 596364780,  '1pMSmW_xbFq0XYdB7nMa5tJcXc2Xo9-sU9kUzpxdO4Ig', 1616,       '{}'::jsonb)
ON CONFLICT DO NOTHING;
