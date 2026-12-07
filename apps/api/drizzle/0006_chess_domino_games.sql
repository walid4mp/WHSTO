INSERT INTO "games" ("slug", "name", "min_players", "max_players", "max_score_per_second") VALUES
  ('chess', '{"ar":"شطرنج","en":"Chess","fr":"Échecs"}'::jsonb, 2, 2, 100),
  ('domino', '{"ar":"دومينو","en":"Dominoes","fr":"Dominos"}'::jsonb, 2, 2, 100)
ON CONFLICT ("slug") DO NOTHING;
