# The same Postgres version as the database, because an older pg_dump refuses a newer server.
FROM postgres:17-alpine
RUN apk add --no-cache rclone && mkdir /kept && chown postgres /kept
COPY backup.sh /usr/local/bin/backup
RUN chmod 755 /usr/local/bin/backup
USER postgres
ENTRYPOINT []
CMD ["backup", "daily"]
