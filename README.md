# Momproject MySQL and HTTPS API

This project supplies the MySQL schema and the Node.js API used by the public flan shop Site.

## Data flow

```text
Customer browser -> shop Site -> HTTPS API -> MySQL Server
Shop manager    -> shop Site -> HTTPS API -> MySQL Server
```

The Site holds the API key server-side. It is never sent to a customer's browser. Once `ADMIN_API_URL` and `ADMIN_API_KEY` are configured in the Site, new customer orders and the admin account are stored in this MySQL database. The manager can also show older orders that were saved in the Site's D1 database before the switch. The Site continues to use D1 for login sessions and rate limits.

## Files

- `database.sql` creates the `momproject` database, `admin_accounts`, and `orders` tables.
- `admin-database.mjs` validates admin details, hashes passwords with scrypt, and runs parameterized queries.
- `order-database.mjs` validates orders and calculates totals, gift quantity, delivery fees, and deposit amount.
- `api-server.mjs` exposes protected `/v1/admin/*` and `/v1/orders` endpoints.
- `render.yaml` is a starting Blueprint configuration for the HTTPS API.

## Host choices

For the database, Oracle MySQL HeatWave advertises an Always Free MySQL system with up to 50 GB of storage and 50 GB of backup storage. Signup may require phone and credit card verification. Always Free has no service-level agreement and limited backup retention, so keep a separate copy of important orders. Confirm current details on [Oracle's MySQL free tier page](https://www.oracle.com/mysql/free/) and [HeatWave feature documentation](https://docs.oracle.com/en-us/iaas/mysql-database/doc/features-mysql-heatwave-service.html).

The API Blueprint uses Render's Free web service, which supplies an HTTPS address and sleeps after a period without traffic. The first request after sleeping can take about a minute. See [Render's free service details](https://render.com/docs/free). A paid, always-on service can be selected later if that delay is inconvenient.

## Create the MySQL database

1. Create an Oracle MySQL HeatWave Always Free database, or use another reachable MySQL Server.
2. Create a limited application user that can read and write only the `momproject.admin_accounts` and `momproject.orders` tables.
3. Run `database.sql` using MySQL Workbench or the MySQL client. Example:

   ```text
   mysql -u <database-admin> -p
   ```

   Then in the MySQL prompt:

   ```sql
   SOURCE C:/Users/Lenovo/Documents/ChatGPT/Momproject/database.sql;
   SHOW TABLES FROM momproject;
   ```

4. HeatWave DB system endpoints are not directly reachable from the public internet. Create a **public OCI Network Load Balancer** in the same VCN with a TCP listener on port `3306` forwarding to the DB system's private endpoint on port `3306`. OCI documents the NLB path for internet access and includes one Network Load Balancer in its Always Free resources. See [Oracle's connection overview](https://docs.oracle.com/en-us/iaas/mysql-database/doc/overview-connecting-db-system.html) and [Always Free resource limits](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm).
5. Restrict the NLB's ingress rule to the outbound CIDR ranges shown in the Render service's **Connect → Outbound** tab. Render publishes service egress ranges for this allowlisting purpose in its [outbound IP documentation](https://render.com/docs/outbound-ip-addresses). Keep MySQL TLS enabled through the NLB. Set `MYSQL_TLS_SERVERNAME` to the original HeatWave DB endpoint hostname so certificate verification uses the DB certificate's name; set `MYSQL_SSL_CA` if the certificate authority is not in Node's default trust store.

## Deploy the API

1. Put these files in a private Git repository connected to Render.
2. In Render, create a Blueprint from that repository and select the Free plan for the `momproject-admin-api` service.
3. Set these service environment variables in Render:

   - `MYSQL_HOST`: MySQL hostname
   - `MYSQL_PORT`: MySQL port, usually `3306`
   - `MYSQL_USER`: limited app user
   - `MYSQL_PASSWORD`: app user password (secret)
   - `MYSQL_DATABASE`: `momproject`
   - `MYSQL_TLS_SERVERNAME`: original MySQL DB endpoint hostname, when `MYSQL_HOST` is the NLB address
   - `MYSQL_SSL_CA`: provider CA certificate if required
   - `ADMIN_API_KEY`: a random secret of at least 32 characters

4. When Render reports the service as live, open `https://<service>.onrender.com/healthz`. A working API returns `{"ok":true}`. Keep in mind that Render Free services sleep when idle and may take about a minute to wake on the next request.

Generate the API key on your computer with Node.js:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

## Connect the Site

After the API is live, set the following server-side Site environment variables and deploy the Site:

- `ADMIN_API_URL`: the API HTTPS URL from Render, without a trailing slash
- `ADMIN_API_KEY`: the same secret configured on Render; mark it secret

The Site's order submit, manager list/update, admin login, initial setup, and password recovery paths will then use this API. Until both variables are set, the Site stays on its existing D1 storage. Do not paste `MYSQL_PASSWORD` or `ADMIN_API_KEY` into chat or commit them to Git.

On first use after connecting, sign in as the shop owner and create the admin username, password, and 10-digit phone number. MySQL stores only a scrypt password hash.

## Endpoints

All endpoints require `Authorization: Bearer <ADMIN_API_KEY>` except `GET /healthz`:

- `POST /v1/admin/status`
- `POST /v1/admin/login`
- `POST /v1/admin/setup`
- `POST /v1/admin/update`
- `POST /v1/admin/password`
- `POST /v1/orders`
- `GET /v1/orders`
- `PATCH /v1/orders/<uuid>`
