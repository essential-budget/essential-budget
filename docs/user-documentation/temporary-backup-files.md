# Temporary backup files

The app uses its private browser storage while preparing encrypted downloads and
verifying selected backups. If the browser closes during that work, the app checks
for abandoned temporary files the next time it opens and removes verified,
app-owned work that is no longer active. Larger cleanup jobs continue in bounded
steps while you use the app.

An export or restore still active in another tab keeps its temporary files. If
cleanup cannot finish, choose **Try again** or **Later** in the cleanup message.
Files whose ownership cannot be verified are preserved. The app can continue to
work while cleanup is pending.

Keep complete downloaded backups and their passphrases until you have checked the
restored data. Temporary browser storage is not a replacement for an independent
backup copy.
