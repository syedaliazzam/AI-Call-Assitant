# Compass: running migration 0012 on Neon

The SQL is in `apps/web/drizzle/0012_compass.sql`. It only adds three new tables and changes nothing that exists (ADR-0050). It has **not** been run.

| Table | What it holds |
|---|---|
| `compass_instructions` | Every saved version of the company's Compass instructions |
| `compass_templates` | Every saved version of each company template |
| `compass_usage_day` | Compass runs, tokens and estimated cost per account and day (counts only) |

Until it runs, Compass works with the built-in templates, no company instructions, and usage counted in the server's memory. Admin → Compass shows a notice and is read only.

## Run it

Do this from the repository's root folder, on the branch that is live (`main` after the release), on a computer with `apps/web/.env.local`.

1. Check that `apps/web/.env.local` has a `DATABASE_URL` line (this computer's has one). If it does not, get it first (this rewrites the file, so keep any values you added by hand):

   ```
   vercel env pull apps/web/.env.local
   ```

2. Run the migration. The command refuses without `--prod`, because the project has only one database:

   ```
   pnpm --filter web db:migrate --prod
   ```

   It prints `db:migrate: database: production`, then applies 0012 only (the earlier ones are already recorded). Running it twice does nothing the second time.

## Check it

- Open **Admin → Compass**. The yellow notice ("Run migration 0012 first") is gone, and **Usage** says "Compass has not been used in the last 7 days" or lists runs. The page checks the tables on each load; company templates and instructions read empty for up to a minute after the migration.
- Or in the Neon console (SQL Editor):

  ```sql
  select table_name from information_schema.tables where table_name like 'compass_%';
  ```

  It lists the three tables.

No redeploy and no restart of the desktop app is needed.

## If something goes wrong

- The migration fails part-way: nothing that exists is affected. Read the message, fix the cause (usually a wrong `DATABASE_URL`), and run it again.
- To take it back, in the Neon SQL Editor (this deletes the company's Compass text and usage counts, nothing else):

  ```sql
  drop table compass_usage_day;
  drop table compass_templates;
  drop table compass_instructions;
  delete from drizzle.__drizzle_migrations where created_at = 1796219903095;
  ```

  The last line lets `db:migrate` apply 0012 again later. Compass goes on working without the tables.
