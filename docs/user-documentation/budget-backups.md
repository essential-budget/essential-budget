# Back up a budget

Select a budget you own, then choose **Budget backups**. Before the first backup,
choose **Backup Passphrase** and save a passphrase you can retrieve without this
device. Setting a passphrase does not create a backup.

Choose **Create budget backup**. The request first waits for background work.
Only a completed backup appears under **Saved backups**. Closing the dialog or
choosing **Stop waiting** stops local progress checks; it does not cancel submitted
work. Reopen the dialog and choose **Refresh backups** or **Check progress**.
To stop unfinished work, choose **Cancel backup work** and wait for its confirmed
status. If cancellation cannot be confirmed, choose **Confirm cancellation**.

Before starting, the group checks available database space and backup storage
settings. If there is not enough space, free space in the group and choose
**Create budget backup** again. If storage cannot be checked, try again shortly
or ask a group administrator to check its settings. Your last completed backup
remains available when either check fails.

If a request's response is lost, choose **Confirm pending request**. This checks
the same request without creating a duplicate backup. The pending request survives
a reload. Avoid clearing this browser's site data until it is confirmed. This
tracking contains request and budget identifiers, not your passphrase.

Under **Saved backups**, choose the dated download button. Wait for verification,
then choose **Save encrypted export** within one minute. Check that your browser
finished saving the ZIP. If the download cannot finish, **Try again** prepares
another download of the same saved backup. **Choose another backup** returns to
the list. **Show older backups** and **Show older activity** page through history;
**Refresh backups** returns to the latest entries.

A budget ZIP contains the budget's records, images and encrypted recovery key.
Keep [a separate export of settings and personal assets](personal-export.md),
including any themes or icons the budget references. Recovery requires the complete
set and each file's exact passphrase. Follow [Restore backups](restore.md) to
verify and restore those files together.

Keep an independent copy of your backups. A ZIP stored only on the same drive
does not protect against losing that drive. Keep the passphrase somewhere you can
access without the original device. Signing out or closing the dialog cancels a
prepared browser download; a completed server backup remains available to its
current owners. Access changes can stop a download before it is ready to save.

## Change the backup passphrase

Select the budget, choose **Backup Passphrase**, then **Change backup passphrase**.
Enter the current passphrase and a different new passphrase, confirm the new one,
and confirm that you can retrieve it without this device. You can paste from a
password manager or deliberately open a recovery sheet. Choose **Save new
passphrase** and wait for the confirmed change. The app verifies the current key
and the new passphrase before saving the encrypted replacement.

If the save is not confirmed, choose **Try again** in that dialog. It checks the
same change without replacing it with another request. If another owner changed
the key or your access changed, refresh before continuing. After closing the dialog
or reloading, reopen **Backup Passphrase** and verify the new passphrase before
assuming the change finished.

Create a new budget backup after a confirmed change. Existing saved backups,
including older backups downloaded again later, still need the passphrase that
protected them when they were created. Changing the passphrase does not update
those copies. Keep password-manager history or the appropriate recovery sheet for
as long as you keep each backup. A forgotten old passphrase cannot be reset to
open an old backup.

## Delete a budget and recover its saved backups

Only the last remaining owner can delete a budget. Select the budget and choose
**Delete Budget**. Review the record counts and the number of completed backups.
Deletion removes the live budget and its financial records. It does not create a
new backup. Cancel and create a backup first if you need a recovery copy of the
current data.

Existing encrypted backups and the images they contain remain available. After
deleting the budget, choose **Deleted budgets** on the Budgets page, then open its
backups and use the dated download button. This entry is available even when you
have no live budgets. If the welcome dialog opens, close it to reach the Budgets
page. On a narrow screen, use **More Options** to find an action that is not shown.

The owner who deleted the budget can recover those backups while their account
still belongs to the group. Former members and earlier creators do not gain
recovery access. Each saved backup requires its original passphrase and contains
only the records saved when it was created. Restoring it creates a new budget;
it does not undo deletion or recover later changes absent from that backup.

If the budget changes during confirmation, choose **Review again** and check the
new counts before confirming. A pending notification, unfinished background work,
or a file that cannot yet be safely removed can prevent deletion. The dialog
explains the blocker. Do not assume the budget was deleted after an error. If the
result is unconfirmed, **Try again** checks the original request.
