-- Only mounted during initialization of the disposable local Postgres volume.
\getenv password POSTGRES_PASSWORD
ALTER ROLE supabase_auth_admin PASSWORD :'password';
ALTER ROLE authenticator PASSWORD :'password';
