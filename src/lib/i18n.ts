import type { AppLang } from '../types/models';

export const UI_TEXT = {
  appName: { hi: 'सेमरिया चर्च मिनिस्ट्री', en: 'Semariya Church Ministry' },
  tagline: {
    hi: 'चर्च समुदाय, प्रार्थना और संगति का मंच',
    en: 'Church Community, Prayer & Fellowship Platform',
  },
  nav: {
    home: { hi: 'मुख्य पृष्ठ', en: 'Home' },
    prayer: { hi: 'प्रार्थना निवेदन', en: 'Prayer Request' },
    emergencyPrayer: { hi: 'आपातकालीन प्रार्थना', en: 'Emergency Prayer' },
    bible: { hi: 'बाइबिल अध्ययन', en: 'Bible Study' },
    geet: { hi: 'मसीही गीत', en: 'Christian Hymns' },
    fellowship: { hi: 'मित्र समूह एवं मीटिंग', en: 'Fellowship & Meetings' },
    sermons: { hi: 'उपदेश', en: 'Sermons' },
    samajseva: { hi: 'समाज सेवा', en: 'Community Service' },
    chat: { hi: 'चैट एवं कॉल', en: 'Chat & Calls' },
    giving: { hi: 'दान एवं दशमांश', en: 'Donations & Tithes' },
    events: { hi: 'कार्यक्रम एवं उपस्थिति', en: 'Events' },
    notifications: { hi: 'सूचनाएं', en: 'Notifications' },
    about: { hi: 'मिनिस्ट्री के बारे में', en: 'About Ministry' },
    admin: { hi: 'एडमिन पैनल', en: 'Admin Panel' },
    settings: { hi: 'सेटिंग्स एवं सहायता', en: 'Settings' },
  },
  common: {
    save: { hi: 'सहेजें', en: 'Save' },
    cancel: { hi: 'रद्द करें', en: 'Cancel' },
    delete: { hi: 'हटाएं', en: 'Delete' },
    restore: { hi: 'पुनर्स्थापित करें', en: 'Restore' },
    edit: { hi: 'संपादित करें', en: 'Edit' },
    search: { hi: 'खोजें...', en: 'Search...' },
    loading: { hi: 'लोड हो रहा है...', en: 'Loading...' },
    submit: { hi: 'जमा करें', en: 'Submit' },
    close: { hi: 'बंद करें', en: 'Close' },
    download: { hi: 'डाउनलोड करें', en: 'Download' },
    viewAll: { hi: 'सभी देखें', en: 'View all' },
    logout: { hi: 'लॉग आउट', en: 'Log out' },
    installApp: { hi: 'ऐप इंस्टॉल करें', en: 'Install App' },
    offlineNotice: {
      hi: 'ऑफ़लाइन मोड — सहेजा गया डेटा दिखाया जा रहा है।',
      en: 'Offline Mode — Showing cached data.',
    },
    confirmDelete: {
      hi: 'क्या आप वाकई इसे रीसायकल बिन में भेजना चाहते हैं?',
      en: 'Are you sure you want to move this item to Recycle Bin?',
    },
    noRecords: { hi: 'अभी कोई रिकॉर्ड उपलब्ध नहीं है।', en: 'No records available yet.' },
  },
  home: {
    dailyVerse: { hi: 'आज का बाइबिल वचन', en: 'Daily Bible Verse' },
    announcements: { hi: 'चर्च सूचनाएं', en: 'Church Announcements' },
    upcomingMeetings: { hi: 'आगामी मीटिंग्स', en: 'Upcoming Meetings' },
    quickAccess: { hi: 'मुख्य अनुभाग', en: 'Main Sections' },
    joinMeeting: { hi: 'मीटिंग में जुड़ें', en: 'Join Meeting' },
  },
  auth: {
    welcome: { hi: 'सेमरिया चर्च मिनिस्ट्री में आपका स्वागत है', en: 'Welcome to Semariya Church Ministry' },
    signIn: { hi: 'लॉग इन करें', en: 'Sign In' },
    register: { hi: 'नया सदस्य पंजीकरण', en: 'Member Registration' },
    forgotPassword: { hi: 'पासवर्ड भूल गए?', en: 'Forgot Password?' },
    googleSignIn: { hi: 'Google से तुरंत जुड़ें', en: 'Continue with Google' },
    fullName: { hi: 'पूरा नाम', en: 'Full Name' },
    address: { hi: 'पता', en: 'Address' },
    mobile: { hi: 'मोबाइल नंबर', en: 'Mobile Number' },
    email: { hi: 'ईमेल पता', en: 'Email Address' },
    password: { hi: 'पासवर्ड', en: 'Password' },
    resetLinkSent: {
      hi: 'पासवर्ड रीसेट लिंक आपके ईमेल पर भेज दिया गया है।',
      en: 'Password reset link has been sent to your email.',
    },
    instantAccessNote: {
      hi: 'पंजीकरण के तुरंत बाद आपको सदस्य भूमिका मिलती है — एडमिन स्वीकृति की आवश्यकता नहीं।',
      en: 'New members gain immediate access with Member role — no Admin approval required.',
    },
  },
} as const;

export function tr(entry: { hi: string; en: string }, lang: AppLang): string {
  return entry[lang] || entry.hi;
}
