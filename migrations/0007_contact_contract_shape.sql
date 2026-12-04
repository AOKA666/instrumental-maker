-- The platform contact contract (owner-accounts.md, "Contact form (every
-- site)"): shipsite_contact_messages rows carry path (the page the message
-- was sent from) and payload (a JSON object with name, email, message and
-- any other field the form has), so the owner's Studio inbox reads the
-- inbox. Additive on purpose: the live Worker keeps writing the legacy
-- columns (email is NOT NULL, and the per-visitor rate limit counts on
-- ip_hash) until this version ships.
ALTER TABLE shipsite_contact_messages ADD COLUMN path TEXT;
ALTER TABLE shipsite_contact_messages ADD COLUMN payload TEXT;
UPDATE shipsite_contact_messages
   SET path = COALESCE(path, '/contact/'),
       payload = json_object('name', COALESCE(name, ''), 'email', email, 'message', message)
 WHERE payload IS NULL;
