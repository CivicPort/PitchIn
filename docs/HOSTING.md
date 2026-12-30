# Putting Pitch In on the internet

The same containers run everywhere. Nothing in the app is tied to one company, so you can start on one server and move later.

| | Your computer | One server | AWS |
|---|---|---|---|
| Good for | Your family, trying changes | A trial with a few families | Paying families |
| Runs on | Kubernetes (kind) or Docker | Docker on any Linux server, such as a DigitalOcean Droplet | ECS Fargate, RDS, S3 and CloudFront |
| Start or update | `make up` | `sh deploy/server/server.sh up` | `sh deploy/aws/deploy.sh up` |
| An update | No pause | A pause of a few seconds | No pause |
| If a machine fails | It is down | It is down until you fix it | AWS replaces the app. The database is one machine unless you pay for a second |

Sign-ups are closed until you open them at `/platform`.

## One server

You need a server with 2 GB of memory and Ubuntu 24.04, and a domain name you control. The first `up` builds the app, which takes a few minutes.

1. Point the domain at the server with an A record.
2. In the server's cloud firewall, allow only ports 22, 80 and 443. Limit 22 to your own address if you can.
3. On the server:

   ```sh
   sudo apt update && sudo apt install -y docker.io docker-compose-v2 git
   git clone <this repository> pitchin && cd pitchin
   sudo SITE=pitchin.example.com sh deploy/server/server.sh up
   sudo sh deploy/server/server.sh super-admin alex
   ```

4. Open `https://pitchin.example.com/platform`, choose **Use a code**, and set a password.

The certificate is fetched and renewed for you. To update later from your own computer, copy `deploy.env.example` to `deploy.env`, fill in the server, and run `make deploy`. It saves the data, sends the code, updates the server and checks the site. On the server itself, `git pull` and `sudo sh deploy/server/server.sh up` do the same. Keep `server.env`, which holds the database password.

To change the address, point the new domain at the server, edit `SITE` in `server.env`, and run `up` again. To keep other addresses working, such as `www` or the old one, point them at the server and add a line like `ALSO=www.pitchin.example.com, old.example.com`. They lead to the main one.

**Backups.** The database is saved every day, and 7 copies stay on the server. That does not help if the server is lost, so copy `backup.env.example` to `backup.env`, fill in a private bucket, and run `up` again. Copies there are kept for 30 days. They hold names, emails and password hashes.

| Command, after `sudo sh deploy/server/server.sh` | What it does |
| --- | --- |
| `status`, `logs`, `down` | See what is running, or stop it and keep the data |
| `backup-now`, `backups` | Save one now, or list them |
| `fetch <name>` | Put one in `backups/` |
| `restore backups/<name>` | Replace the data with it. The current data is saved first |

**Email.** Copy `mail.env.example` to `mail.env`. DigitalOcean [blocks ports 25, 465 and 587](https://docs.digitalocean.com/support/why-is-smtp-blocked/), so use a provider that also takes mail on another port, often 2525, and set `SMTP_PORT` to it.

## AWS

`deploy/aws/main.tf` describes everything it makes. You need [OpenTofu](https://opentofu.org) 1.11 or later, the AWS command line signed in to your account, and Docker.

**It costs money from the first run**, even with nobody using it. The largest parts are the load balancer, the database and three small containers. Put `main.tf`'s sizes into the AWS pricing calculator, and set a budget alert first.

Settings go in `deploy/aws/terraform.tfvars`, which stays out of git. With no settings you get an address from CloudFront. For your own domain, first make a certificate in ACM in `us-east-1`:

```hcl
domain          = "pitchin.example.com"
certificate_arn = "arn:aws:acm:us-east-1:..."
```

Then run `sh deploy/aws/deploy.sh up`. It shows what it would make and asks before doing it, twice the first time. Point the domain at the CloudFront name it prints, then run `sh deploy/aws/deploy.sh super-admin alex`. The code it prints also stays in the AWS log, but works once and only for an hour.

For email, make a secret in Secrets Manager holding `{"user": "...", "pass": "..."}`, and add:

```hcl
mail = { host = "email-smtp.us-east-1.amazonaws.com", port = 587, from = "Pitch In <hello@example.com>", secret_arn = "arn:aws:secretsmanager:..." }
```

- **Only CloudFront is public.** The load balancer and database have no public address, and the containers accept nothing except from the load balancer.
- **The database** can go back to any minute of the last 14 days, and cannot be deleted by accident.
- **State:** OpenTofu keeps a list of what it made in `deploy/aws/terraform.tfstate`. Keep that file. Without it, OpenTofu no longer knows what is yours. Before a second person deploys, move it to an S3 backend.

## Moving from the server to AWS

1. Set up AWS as above, but do not point the domain at it yet, and add nobody.
2. On the server, run `backup-now`, then stop people from using it: `sudo docker compose -p pitchin-server stop caddy`. Run `backup-now` once more and `fetch` that one.
3. Copy the file to your computer and run `sh deploy/aws/deploy.sh import backups/<name>`. It refuses if there are families on AWS already.
4. Open the CloudFront address and check a family you know. Then point the domain at CloudFront.
5. Keep the server for a week before deleting it.

Everyone stays signed in, and passwords and super admins move too.

## What is tested

- `make test` runs the app with a database user that is no superuser, which is all a hosted database allows.
- `make test-server` runs the server setup on this computer with throwaway data: HTTPS, the full run-through, a backup to storage that speaks S3, a restore, and the import that AWS uses into a database that takes only encrypted connections.
- `tofu test` in `deploy/aws` plans everything against a pretend AWS. It has not been run against a real account.
