import { EFFECTIVE_DATE, type LegalDocument, PRIVACY_REVISED_DATE } from "./legal-types";

export const PRIVACY_EN: LegalDocument = {
  title: "VAIXIO Privacy Policy",
  updated: `Effective date: ${EFFECTIVE_DATE} / Last revised: ${PRIVACY_REVISED_DATE}`,
  intro:
    'DIGITAROD ("we", "us") operates VAIXIO (https://vaixio.digitarod.com, the "Service"), a dashboard that helps businesses manage their social media posting. This policy explains how we handle information about our users.',
  sections: [
    {
      heading: "1. Information we collect",
      items: [
        "Account information: the email address used to sign in to the dashboard, your password (stored only as a salted hash), and your Google account ID if you sign in with Google.",
        "Connected account information: for the TikTok, Instagram, Facebook Page and Google Business Profile accounts you connect, the account identifier (for TikTok, the open_id), display name, username, profile image URL, access token and refresh token, granted scopes, and token expiry.",
        "Information from TikTok: open_id, display name and avatar via Login Kit (user.info.basic); available privacy levels, whether comments/duets/stitches are allowed, and maximum video duration via the Content Posting API creator_info endpoint; and the processing status of your posts (publish_id and status).",
        "Post information: the photos and videos you select in the dashboard, the URLs of the videos or images you specify, captions, privacy and interaction settings, commercial content disclosure, and scheduled times.",
        "Activity log: the actions run in the Service (tool name, result, time and duration). Secrets such as tokens and passwords are masked before they are logged.",
        "If you use posting from LINE: the channel secret, channel access token and account name of the LINE Official Account you register; the LINE user ID and display name of each person registered as staff; the photos and captions those staff send; and the results of the posts.",
        "Messages sent to your LINE Official Account: because of how LINE works, messages from people who are not registered staff also reach our server. We do not store their content or use it for posts, except for the name a person sends to make a LINE reservation and the questions handled by AI answers (see below). If you set up forwarding, we pass them on to the services you specify.",
        "If you use review replies: the reviews posted on your Google Business Profile (star rating, text, reviewer's display name and date) and the replies.",
        "If you use LINE reservations: the LINE user ID of the person making the reservation (your customer), the name they enter, the reservation date, time and menu, and its cancellation status; and the busy time ranges of the Google Calendar you connect (we do not retrieve event titles or other details).",
        "If you use AI answers: the questions your customers send on LINE and the answers, their LINE user IDs and the number of uses per day; and the text you register as reference material, including the content of the Google Sheets and Notion tables you choose.",
        "If you connect Notion for LINE reservations: the workspace name, and the names, columns and menu content of the tables you select on Notion's permission screen.",
      ],
    },
    {
      heading: "2. How we use information",
      items: [
        "To post, send drafts to, or schedule posts on the accounts you connected, only as you instruct in the Service.",
        "To show which account you are posting to (name and avatar) and which post settings are available.",
        "To show you the status of your posts and your activity history.",
        "To publish photos and captions sent by registered staff on LINE to the services you selected, and to reply on LINE with confirmations and results.",
        "To notify registered staff of new reviews on LINE, draft replies, and publish on Google the replies that staff have confirmed.",
        "To take reservations for your business: checking available times, registering, changing and cancelling reservations, and contacting the person who made the reservation and your staff on LINE.",
        "To answer questions your customers send on LINE automatically, based on the reference material you register, and to hand over questions we cannot answer to your staff.",
        "To operate and maintain the Service, prevent abuse, and respond to your inquiries.",
      ],
      paragraphs: [
        "Information obtained from TikTok and other connected services is used only for these purposes and only for your own account. We do not sell it, use it for advertising, or share it with third parties for any other purpose.",
      ],
    },
    {
      heading: "3. Storage and security",
      paragraphs: [
        "Access tokens and other credentials are stored on servers we manage, encrypted with AES-256-GCM. All traffic is encrypted with HTTPS. Dashboard sessions use httpOnly cookies.",
        "Photos and videos you select in the dashboard and photos received from LINE are made temporarily available at a hard-to-guess URL so that the destination services can load them. The URL stops working after the retention period below.",
      ],
    },
    {
      heading: "4. Sharing",
      paragraphs: [
        "To publish content as you instruct, we send the necessary information to the connected platform (TikTok, Meta or Google). We use a hosting provider to store data on our behalf. We do not otherwise disclose personal information to third parties unless required by law.",
        "For posting from LINE, we send the necessary information to the LINE service, provided by LY Corporation, in order to deliver confirmation and result messages.",
        "If you set up forwarding to other services on the LINE settings page, we send the notifications received by your LINE Official Account (including message content and the sender's LINE user ID) to the URLs you specify. Handling at the destination is governed by that service's own terms.",
        "For review replies, we send the star rating and text of the review, your business name, the draft reply and your staff's editing requests to Anthropic, PBC (United States), an AI service provider, to draft a reply. The reviewer's display name is not among the items we send. Anthropic may retain this information for up to 30 days, or longer where needed to comply with law or address misuse.",
        "For LINE reservations, we register the name, date, time and menu in the Google Calendar you connected and notify your staff on LINE. We handle the information of people who make reservations on your behalf. If you choose to record reservations in Notion, we also write the same details and the reservation status to the Notion table you select.",
        "For AI answers, we send the question, the most recent exchanges, the reference material you registered and your business name to Anthropic, PBC (United States), mentioned above, to create an answer. LINE user IDs and display names are not among the items we send. Anthropic's retention of this information is the same as for review replies. Questions we cannot answer are sent to your staff on LINE. We handle the information of people who ask questions on your behalf.",
        "VAIXIO's use and transfer to any other app of information received from Google APIs will adhere to the Google API Services User Data Policy, including the Limited Use requirements.",
      ],
    },
    {
      heading: "5. Retention and deletion",
      items: [
        "Tokens for connected accounts are kept until you disconnect the account or ask us to delete them.",
        "You can revoke VAIXIO's access to TikTok at any time in the TikTok app under Settings and privacy > Security > Apps and services permissions. After you revoke access, we can no longer use the token.",
        "Photos you select in the dashboard are deleted about 24 hours after posting. If you do not post them, they are deleted about 24 hours after you select them.",
        "Videos you select in the dashboard are deleted about 24 hours after they are posted, or after a scheduled post runs or is cancelled. If you neither post nor schedule them, they are deleted about 24 hours after you select them.",
        "Photos received from LINE are deleted about 24 hours after posting. If you cancel, they are deleted at that time; if the process is left unfinished, they are deleted about 24 hours after it began. In no case are they kept for more than 7 days.",
        "Your LINE channel secret, channel access token and staff list are deleted when you disconnect LINE on the LINE settings page of the dashboard. You can also remove staff individually. Records of posts made from LINE (sender's user ID, caption and result) are kept until you ask us to delete them.",
        "Review text, reviewer display names and draft replies are deleted about 30 days after we receive them. We keep the review ID, star rating and reply status so that we do not notify you twice about the same review.",
        "Names and LINE user IDs from LINE reservations are deleted about one year after the reservation date. People who want earlier deletion can contact the business they reserved with, or us using the form below. Reservations registered in Google Calendar or recorded in Notion remain in your calendar and table.",
        "For AI answers, recent exchanges are deleted about 30 minutes after the last reply, and LINE user IDs and usage counts about one day later. Questions handed over to staff are kept without identifying the sender and deleted after about 30 days. Reference material is kept until you remove it or ask us to delete it.",
        "To delete your account, connected account data or activity history, contact us using the form below. We will delete the data within 30 days after verifying your identity.",
      ],
    },
    {
      heading: "6. Your rights",
      paragraphs: ["You may request access to, correction of, suspension of use of, or deletion of your information by contacting us."],
    },
    {
      heading: "7. Changes",
      paragraphs: ["We will post any changes to this policy on this page and notify you in the dashboard of significant changes."],
    },
    {
      heading: "8. Contact",
      paragraphs: ["DIGITAROD, Tokyo, Japan. Contact form: https://digitarod.com/お問合せ"],
    },
  ],
};
