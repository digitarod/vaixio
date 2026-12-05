import { EFFECTIVE_DATE, type LegalDocument } from "./legal-types";

export const PRIVACY_EN: LegalDocument = {
  title: "VAIXIO Privacy Policy",
  updated: `Effective date: ${EFFECTIVE_DATE}`,
  intro:
    'DIGITAROD ("we", "us") operates VAIXIO (https://vaixio.digitarod.com, the "Service"), a dashboard that helps businesses manage their social media posting. This policy explains how we handle information about our users.',
  sections: [
    {
      heading: "1. Information we collect",
      items: [
        "Account information: the email address used to sign in to the dashboard, your password (stored only as a salted hash), and your Google account ID if you sign in with Google.",
        "Connected account information: for the TikTok, Instagram, Facebook Page and Google Business Profile accounts you connect, the account identifier (for TikTok, the open_id), display name, username, profile image URL, access token and refresh token, granted scopes, and token expiry.",
        "Information from TikTok: open_id, display name and avatar via Login Kit (user.info.basic); available privacy levels, whether comments/duets/stitches are allowed, and maximum video duration via the Content Posting API creator_info endpoint; and the processing status of your posts (publish_id and status).",
        "Post information: the URLs of the videos or images you choose, captions, privacy and interaction settings, commercial content disclosure, and scheduled times.",
        "Activity log: the actions run in the Service (tool name, result, time and duration). Secrets such as tokens and passwords are masked before they are logged.",
      ],
    },
    {
      heading: "2. How we use information",
      items: [
        "To post, send drafts to, or schedule posts on the accounts you connected, only as you instruct in the Service.",
        "To show which account you are posting to (name and avatar) and which post settings are available.",
        "To show you the status of your posts and your activity history.",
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
      ],
    },
    {
      heading: "4. Sharing",
      paragraphs: [
        "To publish content as you instruct, we send the necessary information to the connected platform (TikTok, Meta or Google). We use a hosting provider to store data on our behalf. We do not otherwise disclose personal information to third parties unless required by law.",
      ],
    },
    {
      heading: "5. Retention and deletion",
      items: [
        "Tokens for connected accounts are kept until you disconnect the account or ask us to delete them.",
        "You can revoke VAIXIO's access to TikTok at any time in the TikTok app under Settings and privacy > Security > Apps and services permissions. After you revoke access, we can no longer use the token.",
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
