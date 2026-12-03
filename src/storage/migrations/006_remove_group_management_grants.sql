DELETE FROM bot_grants
WHERE permission IN ('welcome', 'notes', 'filters', 'pins', 'purges');
