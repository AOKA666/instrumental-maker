-- Google sign-in now captures the visitor's profile name and shows it on
-- /account/. Fresh databases get the column from backend/schema.mjs's DDL;
-- this migration adds it to databases created by migrations 0001-0006.
ALTER TABLE shipsite_sessions ADD COLUMN user_name TEXT;
