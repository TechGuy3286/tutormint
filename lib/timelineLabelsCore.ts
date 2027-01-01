// lib/timelineLabelsCore.ts
//
// Plain-English names for every admin action that can reach the member
// timeline (owner, 20 Oct 2026). Before this, an action with no name of its
// own fell through to a word-by-word reading of its code — "Staff my signups
// whatsapp", "Location not area", "Job pause". Every action written by the
// code, and every one already stored in admin_audit_log, has its own line
// here; scripts/test-timeline-labels.ts fails when a new one is added without
// a name, or when any name contains an underscore, a dot or a code-style word.
//
// Each name is read beside "by <staff name>" on the timeline, so most are
// written as what the staff member did ("Paused a tuition"). The few in
// ACTOR_FIRST put the staff member's name first instead ("Aqsa sent a WhatsApp
// from My sign-ups") and the timeline then leaves out the "by …" line.
//
// PURE — no I/O.

export const AUDIT_LABELS: Record<string, string> = {
  // Accounts
  'account.delete': 'Deleted an account',
  'account.free_leftover': 'Freed a mobile number left by a deleted account',
  'user.delete': 'Deleted an account',
  'member.delete': 'Deleted an account',
  'orphan.backfill': 'Created a missing profile',
  'member.second_role': 'Created a second account on the same mobile',
  'member.convert_role': 'Changed the account type (Parent or Tutor)',
  'member.note': 'Logged a call or note',
  'member.note_withdraw': 'Withdrew a note',
  'member.hide_public': 'Hid the account from public pages',
  'member.unhide_public': 'Took off the test-account mark',
  'member.not_interested': 'Marked as not interested on Follow-ups',
  'member.call_attempt': 'Called, did not reach them (no answer or wrong number)',
  'member.not_interested_undo': 'Put back on Follow-ups (not interested undone)',
  'member.not_interested_return': 'Came back on their own after uploading or paying (was not interested)',
  'member.self_pause': 'Paused their own account',
  'member.self_restore': 'Account came back after a pause',
  'member.erase': 'Account erased on request',
  'contact.withdraw': 'Withdrew a contact number and added it to the Do not use list',
  'contact.do_not_use_remove': 'Removed a number from the Do not use list',
  'job.close_contact_withdrawn': 'Closed a tuition: contact withdrawn',
  'job.pause_contact_complaint': 'Paused a tuition: contact complaint',
  'job.unpause_contact_complaint': 'Unpaused a tuition after a contact complaint',
  'contact.pause_complaint': 'Paused all tuitions using a number (complaint)',
  'contact.unpause_complaint': 'Unpaused all tuitions using a number',
  'contact.self_removed': 'The number’s owner removed it from TutorMint (SMS code) — added to Do not use',
  'job.pause_number_owner': 'Paused a tuition: the number’s owner asked to remove it',
  'member.erase_scheduled': 'Account set to be erased on request',
  'signup_block.allow': 'Allowed a blocked re-sign-up',
  'signup_block.allow_undone': 'Blocked a re-sign-up again',
  'signup_block.keep': 'Kept a re-sign-up blocked',
  'member.erase_cancelled': 'Account erase cancelled',
  'member.email_unblock': 'Let them sign in before confirming their email',
  'member.one_off_email': 'Sent a one-time email',
  'member.export': 'Downloaded the member list',
  'member.change_mobile': 'Changed the mobile number',
  'member.verify_mobile': 'Verified the mobile number by hand',
  'mobile.clear_verification': 'Cleared the mobile verification',
  'otp.reset': 'Reset the verification codes',
  'view_as_tutor': 'Viewed the dashboard as this tutor',

  // Moderation
  'member.warn': 'Warned',
  'member.suspend': 'Suspended',
  'member.unsuspend': 'Reinstated',
  'member.ban': 'Banned for fraud',
  'member.unban': 'Ban lifted',
  'member.message': 'Sent a message from the TutorMint team',
  'member.follow_up': 'Followed up',
  'member.whatsapp_open': 'Opened a WhatsApp chat with a pre-filled message',
  'member.follow_up_undo': 'Undid a follow-up',
  'report.action': 'Acted on a report',
  'report.dismiss': 'Dismissed a report',
  'review.approve': 'Approved a parent review',
  'demo_comment.approve': 'Approved a demo lesson comment',
  'demo_comment.reject': 'Rejected a demo lesson comment',
  'review.reject': 'Rejected a parent review',
  'flag.clear': 'Cleared a flagged message',
  'owner.protection_blocked': 'Tried to change the Owner account and was stopped',

  // Documents and verification
  'tutor.approve': 'Approved the tutor',
  'tutor.hold': 'Put the introduction video on hold',
  'tutor.name_checked': 'Checked the changed name against the CNIC',
  'tutor.rereview_whatsapp': 'Opened WhatsApp: new photo or selfie not approved',
  'tutor.suspend': 'Suspended the tutor',
  'tutor.unsuspend': 'Reinstated the tutor',
  'tutor.edit': 'Edited the tutor record',
  'tutor.slug': 'Changed the profile address',
  'tutor.slug_fix': 'Fixed the profile address to match the name',
  'tutor.import': 'Added tutors by bulk import',
  'tutor.onboarding_done': 'Marked onboarding as done',
  'tutor.verification_removed': 'Removed the verification',
  'parent.verify.approve': 'Approved parent verification',
  'parent.verify.reject': 'Rejected parent verification',
  'document.unlock': 'Unlocked a document for re-upload',
  'document.staff_decision_undo': 'Undid a staff decision on a document',
  'document.cnic_name_mismatch': 'Marked the CNIC name as not matching',
  'document.cnic_name_mismatch_clear': 'Cleared the CNIC name mismatch',
  'member.display_name_edit': 'Changed the Display name',
  'member.cnic_name_edit': 'Changed the Name on CNIC',
  'document.owner_replace': 'Replaced an approved document',
  'document.restore_side': 'Restored a hidden CNIC side',
  'document.rotate': 'Turned a document image',
  'photo.blank_cleared': 'Marked a flagged photo as looks fine',
  'photo.blank_clear_undo': 'Undid looks fine on a flagged photo',
  'profile_photo.rotate': 'Turned the profile picture',
  'profile_photo.crop': 'Cropped the profile picture',
  'profile_photo.crop_reset': 'Reset the profile picture crop',
  'cnic.reveal': 'Showed the full CNIC number',
  'address.reveal': 'Showed the full home address',
  'member.contact_reveal': 'Showed the phone, WhatsApp or email',
  'contact_message.reveal': 'Showed a contact-form sender’s mobile or email',
  'contact_message.done': 'Marked a contact-form message done',
  'contact_message.reopen': 'Reopened a contact-form message',
  'member.on_it': "Said I'm on it",
  'member.on_it_release': "Released I'm on it",
  'member.on_it_reassign': "Handed I'm on it to another staff member",
  'job.contact_check_override': 'Posted a blocked number (Owner, with a reason)',
  'tuition.ai_fill_failed': 'AI fill of Post a tuition failed (technical reason only)',
  'settings.otp_alerts': 'Changed who gets OTP alerts',
  'settings.tuition_pause_days': 'Changed when open tuitions pause',
  'settings.holiday_snowfall': 'Switched the holiday snowfall on or off',
  'settings.holiday_fireworks': 'Switched the holiday fireworks on or off',
  'settings.seasonal_theme': 'Changed a seasonal theme',
  'settings.seasonal_theme_preview': 'Previewed a seasonal theme',
  'settings.docs_due_days': 'Changed how long new tutors have to upload their CNIC',
  'settings.tutor_onboarding': 'Changed the tutor onboarding steps (Before / After fee)',
  'job.pause_extend': 'Extended a tuition by 7 days before it pauses',
  'job.match_whatsapp': 'Sent a matching tuition to a tutor on WhatsApp',
  // Partners' ledger (PR-32) — the Owner's alone; nobody else sees these lines.
  'ledger.add': "Added a Partners' ledger entry",
  'ledger.edit': "Changed a Partners' ledger entry",
  'ledger.void': "Voided a Partners' ledger entry (with a reason)",
  'ledger.receipt': "Attached a receipt to a Partners' ledger entry",
  'ledger.category_add': "Added a Partners' ledger expense category",
  'ledger.category_infrastructure': "Changed whether a Partners' ledger category counts as infrastructure",
  'ledger.settings': "Changed the Partners' ledger profit split setting",
  'ledger.close_year': "Closed a year of the Partners' ledger (no reopen)",
  'ledger.dry_run': "Partners' ledger set-up check (nothing changed)",
  'member.name_edit': 'Changed the name',
  'member.whatsapp_edit': 'Changed the WhatsApp number',
  'member.not_duplicate': 'Marked two accounts as not a duplicate',
  'member.merge': 'Merged two accounts of the same person',
  'member.merge_undo': 'Undid a merge of two accounts',
  'member.view_as_start': 'Started viewing the account as the member (read only)',
  'member.view_as_end': 'Stopped viewing the account as the member',
  'video.visibility': 'Changed who can see the video',

  // Money
  'plan.grant': 'Plan granted',
  'plan.revoke': 'Plan removed',
  'plan.settings': 'Changed a plan setting',
  'payment.approve': 'Payment approved',
  'payment.staff_approve': 'Payment approved by staff (bank credit matched)',
  'payment.staff_approve_refused': 'Staff approval refused — left for the Owner',
  'payment.staff_approve_undo': 'Staff approval undone by the Owner',
  'payment.reopen': 'Reopened a rejected receipt',
  'whatsapp_update.send': 'Sent a WhatsApp update',
  'whatsapp_update.undo': 'Undid a WhatsApp update',
  'whatsapp_update.featured_send': 'Sent Featured matched tuitions on WhatsApp',
  'whatsapp_update.featured_undo': 'Undid a Featured matched-tuitions WhatsApp',
  'payment.approve_undo': 'Undid a payment approval',
  'payment.reject_undo': 'Undid a receipt rejection',
  'payment.receipt_checked': 'Receipt checked for the Owner',
  'payment.bank_link': 'Recorded a bank payment from a bank credit',
  'payment.reject': 'Payment rejected',
  'payment.refund': 'Marked a payment as refunded',
  'payment.checkout_close': 'Closed unfinished checkouts',
  'payment.status_check': 'Checked a payment with PayPro',
  'payments.gateway': 'Changed payment gateway settings',
  'payments.switch': 'Changed a way to pay',
  'payments.bank_details': 'Changed the bank transfer details',
  'payments.alert_emails': 'Changed who gets payment alerts',
  'reconciliation.import': 'Uploaded a gateway file',
  'reconciliation.transfer': 'Recorded a bank transfer',
  'reconciliation.bank_import': 'Uploaded a bank statement',
  'settlement.credit_add': 'Added a bank credit',
  'settlement.credit_add_email': 'Added a bank credit from the bank email',
  'finance.alert_resolve': 'Marked a Finance alert as dealt with',
  'finance.bank_reader': 'Switched the bank email reader on or off',
  'settlement.deduction_add': 'Added a settlement deduction line',
  'settlement.deduction_remove': 'Removed a settlement deduction line',
  'settlement.link': 'Linked a bank credit by hand',
  'settlement.unlink': 'Unlinked a bank credit',
  'settlement.link_reset': 'Put a bank credit back to automatic matching',
  'settlement.ignore': 'Marked a bank credit as not a sale',
  'settlement.auto_link': 'Linked a bank credit to a fee payment automatically',
  'settlement.approval_link': 'Linked a bank credit to a payment on approval',
  'settlement.staff_approval_link': 'Linked a bank credit to a payment on a staff approval',
  'settlement.link_existing': 'Linked a bank credit to an earlier payment',
  'settlement.refund_due': 'Marked a duplicate payment as refund due',
  'settlement.refund_done': 'Marked a duplicate payment as refunded',
  'settlement.relabel': 'Re-labelled a bank credit',
  'settlement.personal': 'Marked a bank credit as not business (personal)',
  'settlement.statement_import': 'Imported a bank statement',
  'settlement.statement_personal': 'Marked a statement entry as not business (personal)',
  'settlement.statement_personal_undo': 'Undid a personal mark on a statement entry',
  'settlement.statement_reclassify': 'Changed the type of a statement entry',
  'settlement.statement_reclassify_undo': 'Undid a statement entry type change',
  'settlement.statement_resolve': 'Added a statement credit as a bank credit',
  'settlement.statement_link_undo': 'Undid a statement credit link',
  'settlement.statement_same_undo': 'Undid a "same money" statement link',
  'settlement.statement_reveal': 'Showed a full account number on the statement',
  'settlement.personal_undo': 'Undid a not business (personal) mark on a bank credit',
  'settings.fee_match_range': 'Changed the fee match range',

  // Staff
  'staff.create': 'Added to staff',
  'staff.remove': 'Removed from staff',
  'staff.former': 'Staff access removed (former staff)',
  'staff.claims_released': 'Open work released (former staff)',
  'staff.pause': 'Staff access paused and signed out of every device',
  'staff.resume': 'Staff access resumed',
  'staff.revoke_sessions': 'Signed out of every device after leaving the team',
  'staff.restore': 'Staff access restored',
  'staff.role_change': 'Staff role changed',
  'staff.grant_existing': 'Given a staff role',
  'staff.invite_resend': 'Staff invite sent again',
  'staff.realistic_target_set': 'Private realistic target set (Owner only)',
  'staff_credit.reassign': 'Paid tutor credit moved to another staff member (with a reason)',
  'staff.suspend': 'Staff access suspended',
  'staff.reactivate': 'Staff access restored',
  'staff.signup_credit': 'Sign-up credited to a staff member',
  'staff.signup_credit_refused': 'Sign-up credited to Admin: the account matches the staff member',
  'staff.join_date_set': 'Joining date set by the Owner',
  'staff.signup_claim': 'Staff claimed this sign-up',
  'staff.signup_claim_approve': 'Staff sign-up claim approved',
  'staff.signup_claim_reject': 'Staff sign-up claim rejected',
  'staff.targets_set': 'Set monthly sign-up targets',
  'staff.target_list': 'Changed who has a sign-up target',
  'staff.my_signups_open': 'Opened My sign-ups',
  'staff.my_signups_whatsapp': 'Sent a WhatsApp from My sign-ups',
  'mfa.enroll': 'Set up two-factor',
  'mfa.reset': 'Two-factor reset',
  'mfa.backup_used': 'Used a backup code',
  'mfa.regenerate': 'Made new backup codes',
  'outreach.contact_logged': 'Logged a call or message',
  'outreach.featured_whatsapp_sent': 'Sent the Featured tuitions WhatsApp',

  // Tuitions
  'job.post': 'Posted a tuition',
  'job.edit': 'Edited a tuition',
  'job.description_revoiced': 'Rewrote a school tuition description in the school voice',
  'job.close': 'Closed a tuition',
  'job.remove': 'Removed a tuition',
  'job.unfeature': 'Took the Featured tag off a tuition',
  'job.pause': 'Paused a tuition',
  'job.resume': 'Resumed a tuition',
  'job.refresh': 'Moved a tuition back to the top',
  'job.merge': 'Merged a repeated tuition into the original',
  'job.city_correct': 'Corrected a tuition’s city',
  'job.contact_number': 'Added the parent’s contact number',
  // Number first (owner, 31 Oct 2026): a Do-not-use or on-hold number refused at step one.
  'job.number_blocked': 'Tried to post a tuition with a blocked number',
  'job.consent_record': 'Recorded the parent’s consent to be listed',
  'job.consent_ask': 'Asked the parent on WhatsApp to agree to be listed',
  'settings.email_type': 'Switched an email type on or off',
  'settings.email_daily_limit': 'Changed the daily email limit',
  'settings.hide_unconsented_numbers': 'Changed whether parent numbers are hidden when consent isn’t recorded',
  'job.contact_message': 'Messaged a tuition contact',
  'applicants.forward': 'Sent applicants to the parent',
  'applicants.forward_undo': 'Undid sending a tutor to the parent',
  'applicants.outcome': 'Recorded the result with the parent',
  // Application tracking (owner, 22 Oct 2026).
  'application.stage': 'Changed an application stage',
  'application.whatsapp_open': 'Opened a WhatsApp check-in with a tutor',
  'city_owner.set': 'Changed a city owner',
  'application.follow_up': 'Sent an application follow-up on WhatsApp',
  'application.follow_up_undo': 'Undid an application follow-up',
  'application.tutor_update': 'Sent a tutor an update on their applications',
  'job.owner_assign': 'Changed the owner of a tuition',

  // Places and search
  'location.area_add': 'Added an area',
  'location.area_keep': 'Kept an area as its own',
  'location.alias': 'Saved a spelling of an area',
  'location.not_area': 'Marked a place as not an area',
  'location.landmark': 'Saved a block or landmark',
  'location.run_review': 'Reviewed an added area',
  'location.undo': 'Undid an area change',
  'search.synonym': 'Added a search word',
  'search.synonym_remove': 'Removed a search word',
  'search.ignore': 'Ignored an unmet search',
  'search.subject_add': 'Added a new subject from a search',
  'search.link_school': 'Linked a search to a school',
  'search_unmet.done': 'Marked an unmet search as done',
  'taxonomy.core': 'Changed a level’s main subjects',
  'taxonomy.search_words': 'Changed search words for a subject',
  // PR-22: Admin → Growth → Search words.
  'search_words.alias': 'Search words: said a search means a subject, level, city, area or online',
  'search_words.alias_undo': 'Search words: took back what a search means',
  'search_words.demand': 'Search words: marked a search as real demand',
  'search_words.demand_undo': 'Search words: took a search off the wanted list',
  'taxonomy.title_name': 'Changed a short name for blog titles',
  'taxonomy.urdu_name': 'Changed a subject’s Urdu name',
  'indexing.skip_not_tuition': 'Stopped Google notices for pages that are not tuitions',

  // Blog, ads and settings
  'blog.generate': 'Wrote a blog draft with AI',
  'blog.draft_from_queue': 'Drafted a blog post from the content queue with AI',
  'content_queue.upload_queries': 'Uploaded Search Console queries to the content queue',
  'blog.generate_test': 'Wrote a test blog draft with AI',
  'blog.fix_ai': 'Asked the AI to fix a blog draft',
  'blog.fix_published': 'Corrected a published blog post',
  'blog.fix_redirect_links': 'Updated old links in blog posts',
  'blog.rename_fee': 'Updated the fee name in blog posts',
  'blog.approve': 'Approved a blog post',
  'blog.publish': 'Published a blog post',
  'blog.schedule': 'Scheduled a blog post',
  'blog.unpublish': 'Unpublished a blog post',
  'blog.delete': 'Deleted a blog post',
  'blog.cover_generate': 'Made a blog cover',
  'blog.queue_dismiss': 'Dismissed a blog topic',
  'notifications.fix_redirect_links': 'Updated old links in notifications',
  'ad.create': 'Created an ad',
  'ad.edit': 'Edited an ad',
  'ad.delete': 'Deleted an ad',
  'ad.status': 'Changed an ad’s status',
  'social.generate': 'Made a social media post',
  'settings.update': 'Changed a site setting',
  'settings.support_whatsapp': 'Changed the support WhatsApp number',
  'template.edit': 'Edited a message template',
  'template.reset': 'Reset a message template to its default',
  'template.review_approve': 'Approved new wording for a message template',
  'template.review_keep': 'Kept the current wording of a message template',
  'template.review_approve_all': 'Approved new wording for all waiting message templates',
  'template.restore': 'Restored earlier wording of a message template',
  'onboarding.mode': 'Changed the tutor sign-up steps setting',
  'sms.test': 'Sent a test SMS',
}

/** Actions read with the staff member's name first, and no "by …" line. */
export const ACTOR_FIRST: Record<string, string> = {
  'staff.my_signups_open': 'opened My sign-ups',
  'staff.my_signups_whatsapp': 'sent a WhatsApp from My sign-ups',
}

/**
 * The words for a code with no name of its own: never shown with underscores
 * or dots. A new action the table does not know yet reads "Staff action" plus
 * its words, so it is at least plain text until it is named.
 */
export function plainWords(code: string): string {
  const words = (code ?? '')
    .replace(/[._-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim()
    .toLowerCase()
  if (!words) return 'Staff action'
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** The timeline name of an admin action (without any item detail). */
export function auditLabel(action: string): string {
  const key = (action ?? '').trim()
  return AUDIT_LABELS[key] ?? plainWords(key)
}

/** "Aqsa sent a WhatsApp from My sign-ups", or null when the action is not one of those. */
export function actorFirstSentence(action: string, actorName: string | null): string | null {
  const tail = ACTOR_FIRST[(action ?? '').trim()]
  if (!tail) return null
  return `${actorName?.trim() || 'A staff member'} ${tail}`
}

/** A label is plain when it has no underscore, no dotted code and no camelCase word. */
export function isPlainLabel(label: string): boolean {
  if (!label.trim()) return false
  if (label.includes('_')) return false
  if (/[a-z]\.[a-z]/i.test(label)) return false
  if (/\b[a-z]+[A-Z][a-zA-Z]*\b/.test(label)) return false
  return true
}
