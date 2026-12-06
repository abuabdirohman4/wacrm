-- Contacts table sorting (Abu 6 Des 2026): the tag-filter RPC takes a sort column and direction.
-- Adds the arguments at the end with defaults, so the old call shape keeps working.
DROP FUNCTION IF EXISTS public.filter_contacts_by_tags(UUID[], TEXT, INT, INT);

CREATE OR REPLACE FUNCTION public.filter_contacts_by_tags(
  p_tag_ids UUID[],
  p_search TEXT DEFAULT NULL,
  p_limit INT DEFAULT 25,
  p_offset INT DEFAULT 0,
  p_sort_col TEXT DEFAULT 'created_at',
  p_sort_asc BOOLEAN DEFAULT FALSE
)
RETURNS TABLE (contact contacts, total_count BIGINT)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH matched AS (
    SELECT DISTINCT c.id, c.created_at, c.name, c.phone, c.email, c.company
    FROM contacts c
    JOIN contact_tags ct ON ct.contact_id = c.id
    WHERE ct.tag_id = ANY(p_tag_ids)
      AND (
        p_search IS NULL
        OR c.name ILIKE '%' || p_search || '%'
        OR c.phone ILIKE '%' || p_search || '%'
        OR c.email ILIKE '%' || p_search || '%'
      )
  ),
  page AS (
    SELECT id, count(*) OVER() AS total_count, name, phone, email, company, created_at
    FROM matched
    ORDER BY
      CASE WHEN p_sort_asc THEN
        CASE p_sort_col WHEN 'name' THEN name WHEN 'phone' THEN phone WHEN 'email' THEN email WHEN 'company' THEN company END
      END ASC NULLS LAST,
      CASE WHEN NOT p_sort_asc THEN
        CASE p_sort_col WHEN 'name' THEN name WHEN 'phone' THEN phone WHEN 'email' THEN email WHEN 'company' THEN company END
      END DESC NULLS LAST,
      CASE WHEN p_sort_col = 'created_at' AND p_sort_asc THEN created_at END ASC,
      CASE WHEN p_sort_col NOT IN ('name','phone','email','company') AND NOT p_sort_asc THEN created_at END DESC,
      id
    LIMIT p_limit OFFSET p_offset
  )
  SELECT c AS contact, page.total_count
  FROM page
  JOIN contacts c ON c.id = page.id
  ORDER BY
    CASE WHEN p_sort_asc THEN
      CASE p_sort_col WHEN 'name' THEN c.name WHEN 'phone' THEN c.phone WHEN 'email' THEN c.email WHEN 'company' THEN c.company END
    END ASC NULLS LAST,
    CASE WHEN NOT p_sort_asc THEN
      CASE p_sort_col WHEN 'name' THEN c.name WHEN 'phone' THEN c.phone WHEN 'email' THEN c.email WHEN 'company' THEN c.company END
    END DESC NULLS LAST,
    CASE WHEN p_sort_col = 'created_at' AND p_sort_asc THEN c.created_at END ASC,
    CASE WHEN p_sort_col NOT IN ('name','phone','email','company') AND NOT p_sort_asc THEN c.created_at END DESC,
    c.id;
$$;

ALTER FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT, TEXT, BOOLEAN) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT, TEXT, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT, TEXT, BOOLEAN) TO authenticated;
