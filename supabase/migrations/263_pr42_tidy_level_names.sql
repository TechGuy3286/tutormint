-- 263_pr42_tidy_level_names.sql — PR-42 Part E.
--
-- Level names with stray spaces inside brackets or before punctuation ("FA ( Part I
-- & Part II)") are tidied to the same form the PR-41 title normaliser shows
-- ("FA (Part I & Part II)"). Only the display name changes: the slug, the ids
-- (taxonomy_master), every tutor/tuition link, URL and alias stay as they are, so
-- filters, matching and search keep working (they go by id and slug).
-- Idempotent: a tidy name is left alone. Additive: no column, no row added or removed.

update public.taxonomy_levels
set name = btrim(
  regexp_replace(
    regexp_replace(
      regexp_replace(
        regexp_replace(name, '\s+', ' ', 'g'),
      '([\(\[])\s+', '\1', 'g'),
    '\s+([\)\]])', '\1', 'g'),
  '\s+([,;:])', '\1', 'g')
)
where name ~ '[\(\[]\s|\s[\)\]]|\s{2}|\s[,;:]|^\s|\s$';
