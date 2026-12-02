// src/components/marketing/marketingContent.ts
//
// Single source of truth for copy used across the public marketing page
// (Nav, Features, Pricing, FAQ, Contact, Footer). Kept deliberately close to
// what src/components/ui/PricingPage.tsx and whatsapp/src/index.ts actually
// do today, so the public page never promises more than the product ships.
//
// NOTE: the on-page FAQ below is mirrored by hand in the FAQPage JSON-LD
// block in index.html. This is a client-rendered SPA with a single static
// index.html shell (no SSR/build-time generation step), so there is no
// automatic way to keep the two in sync — if you edit the questions or
// answers here, update the matching JSON-LD in index.html too.

export const CONTACT = {
  email: 'info@samuhia.co.ke',
  salesEmail: 'sales@samuhia.co.ke',
  whatsapp: '+254791286165',
  whatsappHref: 'https://wa.me/254791286165',
  website: 'https://samuhia.co.ke/',
  appUrl: 'https://plot.samuhia.co.ke/',
};

export const TRIAL_OFFER = 'Get 3 months of Business tier free when you sign up — no card needed';

export interface MarketingTier {
  id: string;
  name: string;
  blurb: string;
  properties: string;
  tenants: string;
  sync: boolean;
  branding: string;
  support: string;
  highlights: string[];
  trialTag?: string;
  /** 'talk' renders a "Talk to us" button instead of "Get Started". */
  cta?: 'talk';
}

// Mirrors planStructure in src/components/ui/PricingPage.tsx.
// Deliberately omits KES prices: those are loaded live from Firestore at
// runtime (loadFirestorePlans) and are not hardcoded anywhere in the app,
// so a static marketing page has no safe number to show pre-signup.
export const MARKETING_TIERS: MarketingTier[] = [
  {
    id: 'free',
    name: 'Free Forever',
    blurb: 'Try Plot Yangu with a single property, no time limit.',
    properties: '1 property',
    tenants: 'Up to 5 tenants',
    sync: false,
    branding: 'Heavy Plot Yangu branding on invoices',
    support: 'Community',
    highlights: ['Invoice generation', 'Local storage on this device', 'WhatsApp/Email sharing'],
  },
  {
    id: 'solo',
    name: 'Solo Property Enterprise',
    blurb: 'Built for a single-property landlord who wants cloud sync and automated notifications without the multi-property tiers.',
    properties: '1 property',
    tenants: 'Up to 20 tenants',
    sync: true,
    branding: 'Plot Yangu branding',
    support: 'WhatsApp',
    highlights: ['Automated tenant notifications', 'Multi-device cloud sync', 'Invoice generation'],
  },
  {
    id: 'business',
    name: 'Business',
    blurb: 'Custom branding and priority support for a growing portfolio.',
    properties: 'Up to 9 properties',
    tenants: 'Up to 126 tenants',
    sync: true,
    branding: 'Your logo — no Plot Yangu branding',
    support: 'Priority email',
    highlights: ['Custom logo/branding', 'Excel/PDF export', 'Arrears tracking', 'Multi-device cloud sync', 'Up to 3 team members (managers and caretakers)'],
    trialTag: '3 months free to start',
  },
  {
    id: 'pro',
    name: 'Professional',
    blurb: 'For larger portfolios that need automated notifications and advanced reporting.',
    properties: 'Up to 16 properties',
    tenants: 'Up to 300 tenants',
    sync: true,
    branding: 'Your logo — no Plot Yangu branding',
    support: 'Priority email + priority WhatsApp',
    highlights: ['Automated tenant notifications', 'Advanced reports', 'Excel/PDF export', 'Arrears tracking', 'Agency accounts: 1 branch office and 10 agents', 'Up to 10 team members'],
  },
  {
    id: 'enterprise',
    name: 'Enterprise',
    blurb: 'Unlimited properties and up to 1,000 tenants with full white-label invoices.',
    properties: 'Unlimited properties',
    tenants: 'Up to 1,000 tenants',
    sync: true,
    branding: 'Full white-label',
    support: 'Phone + WhatsApp',
    highlights: ['Full white-label invoices', 'Bulk invoice sending', 'Advanced analytics', 'Dedicated support', 'Agency accounts: 3 branch offices, 50 agents, 2 accountants'],
  },
  {
    id: 'custom',
    name: 'Custom',
    blurb: 'For agencies that need more offices, agents or accountants than Enterprise.',
    properties: 'Unlimited properties',
    tenants: 'Tenant limit set with you',
    sync: true,
    branding: 'Full white-label',
    support: 'Phone + WhatsApp',
    highlights: ['Offices, agents and accountants sized to your agency', 'Head Office and branch-office dashboards', 'Accountant access with HO-level reporting'],
    cta: 'talk',
  },
];

export interface HowItWorksStep {
  title: string;
  description: string;
}

export const HOW_IT_WORKS: HowItWorksStep[] = [
  {
    title: 'Add a property',
    description: 'Set up each property and its units — everything is saved to this device first, so it works even with no signal.',
  },
  {
    title: 'Build your team',
    description: 'Invite managers, caretakers and accountants, or set up a Head Office with branch offices and agents.',
  },
  {
    title: 'Add tenants and invoice',
    description: 'Attach tenants to units and generate PDF invoices in a few taps.',
  },
  {
    title: 'Collect payments via M-Pesa',
    description: 'Tenants pay by M-Pesa; payments reconcile against the right invoice and flow into your accounts.',
  },
  {
    title: 'Notify tenants automatically',
    description: 'Invoice, payment and overdue reminders go out by SMS, with WhatsApp as backup for tenants who’ve opted in.',
  },
  {
    title: 'Close the month in one click',
    description: 'Build the landlord statement from what was collected, check approvals, and see your profit and loss.',
  },
];

export interface MarketingFeature {
  title: string;
  description: string;
}

export const FEATURES: MarketingFeature[] = [
  {
    title: 'Teams with roles',
    description: 'Invite managers, caretakers and accountants. Each person sees only what their role allows, and every change is recorded in an audit log.',
  },
  {
    title: 'Agency accounts',
    description: 'Run a Head Office with branch offices, agents, office admins and accountants, each with their own dashboard (Professional and above).',
  },
  {
    title: 'Built-in accounting',
    description: 'Rent counts when it is collected. Commission, collection costs and the landlord’s payout come from one engine that balances to the cent.',
  },
  {
    title: 'One-click landlord statements',
    description: 'Build a monthly statement from what was actually collected, then review, finalize and send it. Approvals and arrears are tracked beside it.',
  },
  {
    title: 'Agent profit and loss',
    description: 'See commission, agent fees, other income and expenses as net income, with CSV export for your accountant.',
  },
  {
    title: 'Offline-first, online-first sync',
    description: 'Work with no signal. Changes push at once when online, queue safely when not, and the newest change wins on every device.',
  },
  {
    title: 'M-Pesa payments',
    description: 'Tenants pay by M-Pesa and payments reconcile against the right invoice automatically.',
  },
  {
    title: 'Automatic tenant notifications',
    description: 'Invoice, payment and overdue reminders go out by SMS, falling back to WhatsApp for tenants who’ve given consent.',
  },
  {
    title: 'Landlord Watch',
    description: 'Landlords of agent-managed properties follow rent collected, pending and payable on WhatsApp or the web, read-only.',
  },
  {
    title: 'Invoices and branding',
    description: 'Professional PDF invoices with water and power readings, and your own logo on Business and above.',
  },
  {
    title: 'Arrears tracking',
    description: 'See who’s behind on rent at a glance, tier permitting.',
  },
  {
    title: 'Reports and export',
    description: 'Export to Excel or PDF for your own books or your accountant.',
  },
];

export interface FaqItem {
  question: string;
  answer: string;
}

// Mirrored by hand in the FAQPage JSON-LD in index.html — see note at top of file.
export const FAQS: FaqItem[] = [
  {
    question: 'What is Plot Yangu?',
    answer: 'Plot Yangu is a property management platform for landlords and agencies in Kenya. It keeps properties, tenants, invoices, payments, teams and accounting in one dashboard, and works offline-first with local storage on your device.',
  },
  {
    question: 'Can my team use Plot Yangu together?',
    answer: 'Yes. Owners invite managers and caretakers (up to 3 on Business, 10 on Professional), each with role-based access. Agencies on Professional and above add branch offices and agents, and Enterprise adds accountants.',
  },
  {
    question: 'Does Plot Yangu do accounting?',
    answer: 'Yes. Rent counts only when collected, agent commission is calculated on rent collected, agreed costs are deducted, and the landlord’s payout is shown. Landlord statements build in one click, and agents get a profit and loss, expenses, other income and CSV export.',
  },
  {
    question: 'Who pays the M-Pesa and platform fees?',
    answer: 'Collection costs on payments made through the platform come out of the agent’s commission. They never appear on the landlord’s statement.',
  },
  {
    question: 'Who’s behind Plot Yangu?',
    answer: 'Plot Yangu is built and operated by Samuhia, a Kenyan technology company that also builds Samuhia Payments, Samuhia Desk, MyChama and MyRegister.',
  },
  {
    question: 'Does Plot Yangu work offline?',
    answer: 'Yes. Properties, tenants, and invoices are stored locally on your device first, so you can keep working without a connection. On Solo tier and above, changes sync to the cloud at once when online and queue safely when offline.',
  },
  {
    question: 'What does the free trial actually include?',
    answer: 'New accounts get 3 months of Business tier free, with no card required to sign up — that includes multi-device cloud sync, your own logo on invoices, arrears tracking, a small team and Excel/PDF export for the length of the trial.',
  },
  {
    question: 'How does billing and payment work?',
    answer: 'Subscriptions and SMS credit top-ups are paid by M-Pesa, processed through Paystack. You’ll get an M-Pesa prompt on your phone to enter your PIN and confirm.',
  },
  {
    question: 'Does Plot Yangu notify my tenants automatically?',
    answer: 'Yes — new invoices, payment confirmations, and overdue reminders are sent automatically, by SMS first and WhatsApp as a fallback for tenants who’ve opted in to WhatsApp messages.',
  },
  {
    question: 'What is Landlord Watch?',
    answer: 'Landlord Watch lets a landlord whose property is managed by an agency follow rent collected, pending and payable on WhatsApp or the web. It is read-only, and tenant details stay hidden until unlocked with a one-time SMS code.',
  },
  {
    question: 'Is Plot Yangu available on mobile and desktop?',
    answer: 'Yes. Plot Yangu runs in the browser, as an Android app, and as a desktop app, in addition to the web dashboard.',
  },
];
