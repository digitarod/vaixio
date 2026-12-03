import { EFFECTIVE_DATE, type LegalDocument } from "./legal-types";

export const TERMS_EN: LegalDocument = {
  title: "VAIXIO Terms of Service",
  updated: `Effective date: ${EFFECTIVE_DATE}`,
  intro:
    'These Terms of Service ("Terms") govern your use of VAIXIO (the "Service"), a social media posting management service provided by DIGITAROD ("we", "us"). By using the Service you agree to these Terms.',
  sections: [
    {
      heading: "1. The Service",
      paragraphs: [
        "The Service lets you connect your own social media accounts (such as TikTok, Instagram, Facebook Pages and Google Business Profile) and post, send drafts, schedule posts and review your activity history through a web dashboard or AI agents.",
      ],
    },
    {
      heading: "2. Accounts",
      items: [
        "You must register as a business approved by us and provide accurate information.",
        "You are responsible for keeping your sign-in credentials secure and must not let others use them.",
      ],
    },
    {
      heading: "3. Connected accounts and your content",
      items: [
        "You may connect only accounts that you are authorized to manage.",
        "You are responsible for the content you post (videos, images, text) and for the decision to post it. The Service sends to the connected platform the content you review and confirm in the Service.",
        "You must only post content that does not infringe the copyright, publicity or other rights of others.",
        "You must comply with the terms and guidelines of each connected platform, including TikTok's Terms of Service, Community Guidelines, Branded Content Policy and Music Usage Confirmation. You must disclose commercial content using the disclosure settings in the Service.",
      ],
    },
    {
      heading: "4. Prohibited conduct",
      items: [
        "Violating laws or public order.",
        "Impersonating others or connecting accounts you are not authorized to manage.",
        "Spam, mass posting of identical content, or other conduct that disrupts connected platforms.",
        "Placing excessive load on, or gaining unauthorized access to, our systems.",
        "Any other conduct we reasonably consider inappropriate.",
      ],
    },
    {
      heading: "5. Connected platforms",
      paragraphs: [
        "Some or all features may be unavailable because of changes, reviews, outages or posting limits of the connected platforms. We are not liable for damages caused by such circumstances.",
      ],
    },
    {
      heading: "6. Changes to and suspension of the Service",
      paragraphs: ["We may change or suspend all or part of the Service without prior notice for maintenance or to address problems."],
    },
    {
      heading: "7. Suspension and termination",
      items: [
        "We may suspend your use of the Service without prior notice if you violate these Terms.",
        "You may close your account by contacting us. Your information is then handled as described in our Privacy Policy.",
      ],
    },
    {
      heading: "8. Disclaimer and limitation of liability",
      paragraphs: [
        "The Service is provided without warranties of any kind. Except in cases of our willful misconduct or gross negligence, our total liability is limited to the fees you paid us in the three months before the claim.",
      ],
    },
    {
      heading: "9. Privacy",
      paragraphs: ["We handle your information as described in our Privacy Policy (https://vaixio.digitarod.com/privacy?lang=en)."],
    },
    {
      heading: "10. Changes to these Terms",
      paragraphs: ["We may update these Terms. Updated Terms take effect when posted on this page."],
    },
    {
      heading: "11. Governing law and jurisdiction",
      paragraphs: ["These Terms are governed by the laws of Japan. The Tokyo District Court has exclusive jurisdiction in the first instance over any dispute relating to the Service."],
    },
    {
      heading: "Contact",
      paragraphs: ["DIGITAROD, Tokyo, Japan. Contact form: https://digitarod.com/お問合せ"],
    },
  ],
};
