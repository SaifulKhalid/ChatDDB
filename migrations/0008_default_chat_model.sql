UPDATE ai_routes
SET upstream_model_id = 'deepseek-v4.1-flash', updated_at = unixepoch() * 1000
WHERE id = 'rt-chatgpt-1'
  AND service_id = (SELECT id FROM ai_services WHERE key = 'chatgpt');

UPDATE ai_services
SET default_service = (key = 'chatgpt'), updated_at = unixepoch() * 1000
WHERE default_service <> (key = 'chatgpt')
  AND EXISTS (SELECT 1 FROM ai_services WHERE key = 'chatgpt' AND enabled = 1);
