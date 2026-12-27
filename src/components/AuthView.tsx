import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  confirmPasswordReset,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  updateProfile,
  verifyPasswordResetCode,
} from 'firebase/auth';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Copy,
  Download,
  Globe,
  KeyRound,
  Loader2,
  Mail,
  MapPin,
  Phone,
  ShieldCheck,
  Smartphone,
  User,
} from 'lucide-react';
import { auth, ensurePermanentAuthPersistence, googleProvider, signInWithGoogleAdaptive } from '../lib/firebase';
import { useApp } from './AppContext';
import { suppressFocusShield } from './GlobalScreenshotShield';
import { tr, UI_TEXT } from '../lib/i18n';
import { savePhoneProfileHint } from '../lib/phoneProfileCache';
import { PWAInstallButton } from './PWAControls';

const HERO_IMAGE = '/src/assets/images/semariya_hero_church_1797777935603.jpg';
const FIREBASE_PROVIDERS_URL =
  'https://console.firebase.google.com/project/stable-outpost-f4cnq/authentication/providers';

const GoogleMark: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
    <path
      fill="#4285F4"
      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
    />
    <path
      fill="#34A853"
      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
    />
    <path
      fill="#FBBC05"
      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
    />
    <path
      fill="#EA4335"
      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
    />
  </svg>
);

export const AuthView: React.FC = () => {
  const { lang, setLang, notify, authInitError, clearAuthInitError, applyAuthUser } = useApp();

  // Strictly two login methods: Direct Google | Google (Gmail) + Password
  const [authMethod, setAuthMethod] = useState<'google' | 'password'>('google');
  const [emailMode, setEmailMode] = useState<'login' | 'register' | 'reset'>('login');

  // Mandatory profile fields (collected on registration OR enforced right after login via CompleteProfileGate)
  const [fullName, setFullName] = useState('');
  const [mobile, setMobile] = useState('');
  const [place, setPlace] = useState('');

  // Google (Gmail) + Password fields
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [resetSent, setResetSent] = useState(false);
  const [resetCode, setResetCode] = useState('');
  const [newResetPassword, setNewResetPassword] = useState('');
  const [confirmResetPassword, setConfirmResetPassword] = useState('');
  const [resetResendCooldown, setResetResendCooldown] = useState(0);

  // UI state
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState('');
  const [emailProviderDisabled, setEmailProviderDisabled] = useState(false);
  const [popupFailed, setPopupFailed] = useState(false);

  const loginInFlightRef = useRef(false);

  useEffect(() => {
    if (resetResendCooldown <= 0) return;
    const timer = window.setTimeout(() => setResetResendCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [resetResendCooldown]);

  // Auto-open in-app Gmail password reset flow if opened with ?mode=resetPassword&oobCode=...
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const params = new URLSearchParams(window.location.search);
      const urlMode = params.get('mode');
      const oobCode = params.get('oobCode');
      if (urlMode === 'resetPassword' && oobCode) {
        setAuthMethod('password');
        setEmailMode('reset');
        setResetSent(true);
        setResetCode(oobCode.trim());
        verifyPasswordResetCode(auth, oobCode.trim())
          .then((verifiedEmail) => {
            if (verifiedEmail) setEmail(verifiedEmail);
          })
          .catch(() => {});
      }
    } catch {
      // ignore URL parsing errors
    }
  }, []);

  const isInAppWebView = useMemo(() => {
    if (typeof window === 'undefined') return false;
    const ua = navigator.userAgent || '';
    return /FBAN|FBAV|Instagram|WhatsApp|Line\/|MicroMessenger|Twitter|Telegram|; wv\)|\bWebView\b/i.test(ua);
  }, []);

  const persistPendingReg = (override?: { fullName?: string; mobile?: string; address?: string }) => {
    const cleanName = (override?.fullName ?? fullName).trim();
    const cleanMobile = (override?.mobile ?? mobile).trim();
    const cleanAddress = (override?.address ?? place).trim();
    if (!cleanName && !cleanMobile && !cleanAddress) return;
    const raw = JSON.stringify({
      fullName: cleanName,
      mobile: cleanMobile,
      address: cleanAddress,
    });
    try {
      sessionStorage.setItem('semariya_pending_reg', raw);
    } catch {
      // ignore storage errors
    }
    try {
      localStorage.setItem('semariya_pending_reg', raw);
    } catch {
      // ignore storage errors
    }
  };

  const formatAuthError = (err: unknown): string => {
    const code = (err as { code?: string })?.code || '';
    const raw = err instanceof Error ? err.message : String(err);

    if (
      code === 'auth/operation-not-allowed' ||
      raw.includes('operation-not-allowed') ||
      raw.includes('PASSWORD_LOGIN_DISABLED')
    ) {
      setEmailProviderDisabled(true);
      return lang === 'hi'
        ? 'Firebase Console में Email/Password लॉग इन अभी चालू नहीं है। कृपया Authentication → Sign-in method → Email/Password को Enable करके Save करें।'
        : 'Email/Password sign-in is not enabled in Firebase Console yet. Go to Authentication → Sign-in method → Email/Password → Enable → Save.';
    }
    if (code === 'auth/invalid-email') {
      return lang === 'hi'
        ? 'कृपया सही Gmail / ईमेल पता दर्ज करें।'
        : 'Please enter a valid Gmail / email address.';
    }
    if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
      return lang === 'hi'
        ? 'Gmail/ईमेल या पासवर्ड गलत है। यदि आपका खाता नया है तो "नया खाता बनाएं" चुनें।'
        : 'Invalid email or password. If you are new, choose "Create Account".';
    }
    if (code === 'auth/email-already-in-use') {
      return lang === 'hi'
        ? 'यह Gmail/ईमेल पहले से पंजीकृत है। कृपया लॉग इन करें या Direct Google से प्रवेश करें।'
        : 'This email is already registered. Please sign in or use Direct Google.';
    }
    if (code === 'auth/weak-password') {
      return lang === 'hi'
        ? 'पासवर्ड कम से कम 6 अक्षरों का होना चाहिए।'
        : 'Password must be at least 6 characters long.';
    }
    if (code === 'auth/unauthorized-domain') {
      return lang === 'hi'
        ? 'यह डोमेन Firebase Authentication के Authorized Domains में नहीं है।'
        : 'This domain is not authorized in Firebase Authentication settings.';
    }
    if (code === 'auth/popup-closed-by-user') {
      return lang === 'hi'
        ? 'Google लॉग इन विंडो बंद हो गई। कृपया दोबारा प्रयास करें।'
        : 'The Google sign-in popup closed before completing. Please try again.';
    }
    if (code === 'auth/popup-blocked') {
      return lang === 'hi'
        ? 'ब्राउज़र ने पॉपअप रोक दिया। कृपया पॉपअप Allow करें या लिंक Chrome में खोलें।'
        : 'Popup was blocked by your browser. Please allow popups or open the link in Chrome.';
    }
    if (code === 'auth/network-request-failed') {
      return lang === 'hi'
        ? 'नेटवर्क त्रुटि। कृपया अपना इंटरनेट कनेक्शन जांचें।'
        : 'Network error. Please check your internet connection.';
    }
    if (code === 'auth/too-many-requests') {
      return lang === 'hi'
        ? 'बहुत अधिक प्रयास किए गए। कृपया कुछ देर बाद पुनः प्रयास करें।'
        : 'Too many attempts. Please wait a moment and try again.';
    }
    if (code === 'auth/internal-error') {
      return lang === 'hi'
        ? 'Firebase Auth में आंतरिक त्रुटि हुई। कृपया पेज रीफ्रेश करके पुनः प्रयास करें।'
        : 'Firebase Auth internal error occurred. Please refresh and try again.';
    }
    return raw;
  };

  useEffect(() => {
    if (authInitError) {
      setErrorText(formatAuthError(authInitError));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authInitError]);

  const validateRequiredProfileFields = (): boolean => {
    const cleanName = fullName.trim();
    const cleanMobileDigits = mobile.replace(/\D/g, '');
    const cleanPlace = place.trim();
    if (!cleanName || cleanName.toLowerCase() === 'member' || cleanName.length < 2) {
      setErrorText(
        lang === 'hi' ? 'कृपया अपना पूरा नाम दर्ज करें।' : 'Please enter your full name.',
      );
      return false;
    }
    if (cleanMobileDigits.length < 10) {
      setErrorText(
        lang === 'hi'
          ? 'कृपया सही 10 अंकों का मोबाइल नंबर दर्ज करें।'
          : 'Please enter a valid 10-digit mobile number.',
      );
      return false;
    }
    if (!cleanPlace || cleanPlace.length < 2) {
      setErrorText(
        lang === 'hi'
          ? 'कृपया अपना स्थान / गांव / शहर दर्ज करें।'
          : 'Please enter your place / village / city.',
      );
      return false;
    }
    return true;
  };

  const copyAppLink = async () => {
    const url = window.location.origin;
    try {
      await navigator.clipboard?.writeText(url);
      notify(
        lang === 'hi'
          ? 'ऐप लिंक कॉपी हो गया! इसे Chrome या Safari में खोलें।'
          : 'App link copied! Open it in Chrome or Safari.',
        'success',
      );
    } catch {
      notify(url, 'info');
    }
  };

  // --- Method 1: Direct Google Sign-In (Adaptive for standalone APK/PWA via redirect fallback) ---
  const handleDirectGoogleSignIn = async () => {
    if (loginInFlightRef.current) return;
    suppressFocusShield(60000);
    loginInFlightRef.current = true;
    clearAuthInitError();
    setErrorText('');
    setEmailProviderDisabled(false);
    setPopupFailed(false);
    setSubmitting(true);
    try {
      const res = await signInWithGoogleAdaptive(auth, googleProvider);
      if (res && res.user) {
        void ensurePermanentAuthPersistence();
        applyAuthUser(res.user);
        notify(
          lang === 'hi' ? 'Google से लॉग इन सफल! स्वागत है।' : 'Signed in with Google! Welcome.',
          'success',
        );
      }
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/cancelled-popup-request') return;
      if (code === 'auth/popup-closed-by-user' || code === 'auth/popup-blocked') {
        setPopupFailed(true);
      }
      setErrorText(formatAuthError(err));
    } finally {
      loginInFlightRef.current = false;
      setSubmitting(false);
    }
  };

  // --- Method 2: Google (Gmail) + Password ---
  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorText('');
    setEmailProviderDisabled(false);
    const cleanEmail = email.trim();
    if (!cleanEmail && !(emailMode === 'reset' && resetSent)) {
      setErrorText(lang === 'hi' ? 'कृपया Gmail / ईमेल दर्ज करें।' : 'Please enter your Gmail / email.');
      return;
    }

    if (emailMode === 'register' && !validateRequiredProfileFields()) {
      return;
    }

    setSubmitting(true);
    try {
      await ensurePermanentAuthPersistence();
      if (emailMode === 'login') {
        const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
        applyAuthUser(cred.user);
        notify(
          lang === 'hi' ? 'स्वागत है! आपका लॉग इन सफल रहा।' : 'Welcome back! Sign-in successful.',
          'success',
        );
      } else if (emailMode === 'register') {
        persistPendingReg();
        const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
        await updateProfile(cred.user, { displayName: fullName.trim() }).catch(() => {});
        await sendEmailVerification(cred.user).catch(() => {});
        savePhoneProfileHint({ mobile, fullName, address: place });
        applyAuthUser(cred.user);
        notify(
          lang === 'hi'
            ? 'खाता बन गया! आपका स्वागत है।'
            : 'Account created! Welcome to Semariya Church Ministry.',
          'success',
        );
      } else if (!resetSent) {
        await sendPasswordResetEmail(auth, cleanEmail);
        setResetSent(true);
        setResetResendCooldown(45);
        notify(
          lang === 'hi'
            ? `${cleanEmail} पर पासवर्ड रीसेट लिंक / कोड भेज दिया गया है।`
            : `Password reset link / code sent to ${cleanEmail}.`,
          'success',
        );
      } else {
        const cleanCode = (() => {
          const raw = resetCode.trim();
          const match = raw.match(/oobCode=([^&]+)/i);
          return match ? decodeURIComponent(match[1]) : raw;
        })();
        if (!cleanCode) {
          setErrorText(
            lang === 'hi'
              ? 'कृपया Gmail में आया रीसेट कोड / लिंक पेस्ट करें या सीधे Gmail लिंक पर क्लिक करें।'
              : 'Please paste the reset code / link from Gmail, or tap the link in your email directly.',
          );
          return;
        }
        if (newResetPassword.length < 6) {
          setErrorText(
            lang === 'hi'
              ? 'नया पासवर्ड कम से कम 6 अक्षरों का होना चाहिए।'
              : 'New password must be at least 6 characters long.',
          );
          return;
        }
        if (newResetPassword !== confirmResetPassword) {
          setErrorText(
            lang === 'hi'
              ? 'दोनों पासवर्ड मेल नहीं खा रहे हैं।'
              : 'Passwords do not match.',
          );
          return;
        }
        const verifiedEmail = await verifyPasswordResetCode(auth, cleanCode);
        await confirmPasswordReset(auth, cleanCode, newResetPassword);
        if (verifiedEmail) setEmail(verifiedEmail);
        setPassword('');
        setResetCode('');
        setNewResetPassword('');
        setConfirmResetPassword('');
        setResetSent(false);
        setEmailMode('login');
        notify(
          lang === 'hi'
            ? 'पासवर्ड सफलतापूर्वक बदल गया! अब नए पासवर्ड से लॉग इन करें।'
            : 'Password updated! Please sign in with your new password.',
          'success',
        );
      }
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/invalid-action-code' || code === 'auth/expired-action-code') {
        setErrorText(
          lang === 'hi'
            ? 'यह रीसेट कोड गलत या एक्सपायर हो चुका है। कृपया नया रीसेट ईमेल मंगाएं।'
            : 'This reset code is invalid or expired. Please request a new reset email.',
        );
      } else {
        setErrorText(formatAuthError(err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendResetEmail = async () => {
    const cleanEmail = email.trim();
    if (!cleanEmail || resetResendCooldown > 0 || submitting) return;
    setErrorText('');
    setSubmitting(true);
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      setResetResendCooldown(45);
      notify(
        lang === 'hi'
          ? `${cleanEmail} पर नया रीसेट ईमेल भेजा गया।`
          : `New reset email sent to ${cleanEmail}.`,
        'success',
      );
    } catch (err) {
      setErrorText(formatAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const switchMethod = (method: 'google' | 'password') => {
    if (method === authMethod) return;
    setErrorText('');
    setEmailProviderDisabled(false);
    setPopupFailed(false);
    setAuthMethod(method);
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-2 bg-[#F8F9FA] dark:bg-[#101214]">
      {/* Left sanctuary visual panel */}
      <div className="relative hidden lg:flex flex-col justify-between overflow-hidden bg-[#142944]">
        <img
          src={HERO_IMAGE}
          alt="Semariya Church Sanctuary"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0D1B2A]/90 via-[#0D1B2A]/45 to-[#0D1B2A]/25" />

        <div className="relative z-10 p-10 flex items-center justify-between">
          <div className="text-white">
            <div className="font-display text-3xl font-bold tracking-tight">{tr(UI_TEXT.appName, lang)}</div>
            <div className="text-sm text-slate-200 mt-1">{tr(UI_TEXT.tagline, lang)}</div>
          </div>
        </div>

        <div className="relative z-10 p-10 max-w-xl">
          <blockquote className="font-display text-3xl text-white leading-snug">
            {lang === 'hi'
              ? '“क्योंकि जहां दो या तीन मेरे नाम पर इकट्ठे होते हैं, वहां मैं उन के बीच में हूं।”'
              : '“For where two or three are gathered together in my name, there am I in the midst of them.”'}
          </blockquote>
          <p className="mt-4 text-sm text-[#E5CFA3]">
            {lang === 'hi' ? 'मत्ती 18:20 · सेमरिया चर्च मिनिस्ट्री' : 'Matthew 18:20 · Semariya Church Ministry'}
          </p>
        </div>
      </div>

      {/* Right auth form panel */}
      <div className="flex flex-col justify-between p-5 sm:p-10 lg:p-12">
        <div className="flex items-center justify-between">
          <div className="lg:hidden">
            <div className="font-display text-xl font-bold text-[#1E3A5F] dark:text-white">
              {tr(UI_TEXT.appName, lang)}
            </div>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <PWAInstallButton lang={lang} compact />
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800">
              <Globe className="w-3.5 h-3.5 text-slate-500 ml-2 mr-1" />
              <button
                type="button"
                onClick={() => setLang('hi')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  lang === 'hi'
                    ? 'bg-white dark:bg-[#1E3A5F] text-[#181B20] dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                हिंदी
              </button>
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  lang === 'en'
                    ? 'bg-white dark:bg-[#1E3A5F] text-[#181B20] dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                English
              </button>
            </div>
          </div>
        </div>

        <div className="w-full max-w-md mx-auto my-6">
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#181B20] dark:text-white">
            {lang === 'hi' ? 'लॉग इन / नया पंजीकरण' : 'Sign In / Register'}
          </h1>
          <p className="mt-2 text-sm sm:text-base text-[#5B6270] dark:text-slate-300 leading-relaxed">
            {lang === 'hi'
              ? 'Google से या Gmail + पासवर्ड से प्रवेश करें। दोनों में नाम, मोबाइल नंबर और स्थान भरना अनिवार्य है।'
              : 'Sign in with Google or Gmail + Password. Name, mobile number, and place are mandatory in both methods.'}
          </p>

          {/* Two Login Method Switcher: Google (Left) | Gmail + Password (Right) */}
          <div className="mt-5 grid grid-cols-2 gap-2 p-1.5 rounded-2xl bg-[#EAE6DF] dark:bg-[#1E2228]">
            <button
              type="button"
              onClick={() => switchMethod('google')}
              className={`h-12 rounded-xl text-sm sm:text-base font-bold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                authMethod === 'google'
                  ? 'bg-[#1E3A5F] text-white shadow-sm'
                  : 'text-[#475060] dark:text-slate-300 hover:bg-white/60 dark:hover:bg-white/5'
              }`}
            >
              <GoogleMark className="w-4 h-4 shrink-0 bg-white rounded-full p-0.5" />
              <span className="truncate">{lang === 'hi' ? 'Google से लॉग इन' : 'Google'}</span>
            </button>
            <button
              type="button"
              onClick={() => switchMethod('password')}
              className={`h-12 rounded-xl text-sm sm:text-base font-bold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                authMethod === 'password'
                  ? 'bg-[#1E3A5F] text-white shadow-sm'
                  : 'text-[#475060] dark:text-slate-300 hover:bg-white/60 dark:hover:bg-white/5'
              }`}
            >
              <Mail className="w-4 h-4 shrink-0" />
              <span className="truncate">{lang === 'hi' ? 'Gmail + पासवर्ड' : 'Gmail + Password'}</span>
            </button>
          </div>

          {isInAppWebView && (
            <div className="mt-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 p-3.5 text-sm text-amber-950 dark:text-amber-100 space-y-2.5">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <span className="leading-relaxed">
                  {lang === 'hi'
                    ? 'यह ऐप इन-ऐप ब्राउज़र में खुला है। Google लॉग इन के लिए लिंक कॉपी करके Chrome या Safari में खोलें।'
                    : 'Opened inside an in-app browser. Copy the link and open in Chrome or Safari for smooth Google Sign-In.'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void copyAppLink()}
                className="w-full h-10 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer shadow-sm"
              >
                <Copy className="w-4 h-4" />
                {lang === 'hi' ? 'ऐप लिंक कॉपी करें (Chrome में खोलें)' : 'Copy App Link'}
              </button>
            </div>
          )}

          {/* Main Auth Card */}
          <div className="mt-4 rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-5 sm:p-6 shadow-sm space-y-4">
            {/* Firebase Console Helper (only shown if Email/Password isn't toggled on yet) */}
            {emailProviderDisabled && authMethod === 'password' && (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-900/60 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 leading-relaxed space-y-1.5">
                <div>
                  {lang === 'hi'
                    ? 'Firebase Console में Email/Password अभी चालू नहीं है। इसे चालू करने के लिए Authentication → Sign-in method → Email/Password को Enable करके Save करें।'
                    : 'Email/Password is disabled in Firebase Console. Enable Authentication → Sign-in method → Email/Password → Save.'}
                </div>
                <a
                  href={FIREBASE_PROVIDERS_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block font-semibold underline text-[#1E3A5F] dark:text-[#E5CFA3]"
                >
                  {lang === 'hi' ? 'Firebase Console खोलें ↗' : 'Open Firebase Console ↗'}
                </a>
              </div>
            )}

            {/* METHOD 1: DIRECT GOOGLE */}
            {authMethod === 'google' && (
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <h2 className="text-base sm:text-lg font-bold text-[#181B20] dark:text-white">
                    {lang === 'hi' ? 'Google से सीधा लॉग इन' : 'Direct Google Sign-In'}
                  </h2>
                  <p className="text-sm text-[#5B6270] dark:text-slate-300 leading-relaxed">
                    {lang === 'hi'
                      ? 'अपने Google खाते से एक क्लिक में प्रवेश करें। नए या अधूरे खातों के लिए नाम, मोबाइल नंबर और स्थान भरना अनिवार्य होगा।'
                      : 'Sign in with one tap using your Google account. Completing Name, Mobile Number, and Place is mandatory to access the app.'}
                  </p>
                </div>

                {errorText && (
                  <div className="rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 px-4 py-3 text-sm text-red-800 dark:text-red-200">
                    {errorText}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => void handleDirectGoogleSignIn()}
                  disabled={submitting}
                  className="w-full h-13 rounded-xl bg-[#1E3A5F] hover:bg-[#142944] text-white text-base font-bold shadow-md transition-colors flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-60"
                >
                  {submitting ? <Loader2 className="w-5 h-5 animate-spin" /> : <GoogleMark className="w-5 h-5 bg-white rounded-full p-0.5" />}
                  <span>{lang === 'hi' ? 'Google से लॉग इन करें' : 'Continue with Google'}</span>
                </button>

                {popupFailed && (
                  <button
                    type="button"
                    onClick={() => void copyAppLink()}
                    className="w-full h-10 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Copy className="w-4 h-4" />
                    {lang === 'hi' ? 'ऐप लिंक कॉपी करें (Chrome में खोलें)' : 'Copy App Link (Open in Chrome)'}
                  </button>
                )}

                <div className="rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#E7E1D7] dark:border-[#2A2E35] px-4 py-3 text-xs sm:text-sm text-[#475060] dark:text-slate-300 flex items-start gap-2.5">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">
                    {lang === 'hi'
                      ? 'अनिवार्य प्रोफ़ाइल विवरण: पूरा नाम, 10 अंकों का मोबाइल नंबर और स्थान / शहर / गांव।'
                      : 'Mandatory profile details: Full Name, 10-digit Mobile Number, and Place / City / Village.'}
                  </span>
                </div>
              </div>
            )}

            {/* METHOD 2: GOOGLE (GMAIL) + PASSWORD */}
            {authMethod === 'password' && (
              <form onSubmit={handleEmailSubmit} className="space-y-3.5">
                {emailMode !== 'reset' && (
                  <div className="flex items-center gap-2 border-b border-[#EFECE6] dark:border-[#262B32] pb-2.5">
                    <button
                      type="button"
                      onClick={() => { setErrorText(''); setEmailMode('login'); }}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                        emailMode === 'login'
                          ? 'bg-[#1E3A5F]/10 text-[#1E3A5F] dark:bg-[#C59D5F]/20 dark:text-[#E5CFA3]'
                          : 'text-[#5B6270] dark:text-slate-400'
                      }`}
                    >
                      {lang === 'hi' ? 'लॉग इन' : 'Sign In'}
                    </button>
                    <button
                      type="button"
                      onClick={() => { setErrorText(''); setEmailMode('register'); }}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                        emailMode === 'register'
                          ? 'bg-[#1E3A5F]/10 text-[#1E3A5F] dark:bg-[#C59D5F]/20 dark:text-[#E5CFA3]'
                          : 'text-[#5B6270] dark:text-slate-400'
                      }`}
                    >
                      {lang === 'hi' ? 'नया खाता बनाएं' : 'Create Account'}
                    </button>
                  </div>
                )}

                {emailMode === 'register' && (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-[#475060] dark:text-slate-300 mb-1">
                        {lang === 'hi' ? 'पूरा नाम' : 'Full Name'} *
                      </label>
                      <div className="relative">
                        <User className="w-4 h-4 text-[#78808E] absolute left-3 top-3.5" />
                        <input
                          required
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder={lang === 'hi' ? 'उदा. अमित मसीह' : 'e.g. Amit Masih'}
                          className="w-full h-11 pl-9 pr-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-[#475060] dark:text-slate-300 mb-1">
                          {lang === 'hi' ? 'मोबाइल नंबर' : 'Mobile Number'} *
                        </label>
                        <div className="relative">
                          <Phone className="w-4 h-4 text-[#78808E] absolute left-3 top-3.5" />
                          <input
                            required
                            type="tel"
                            inputMode="tel"
                            value={mobile}
                            onChange={(e) => setMobile(e.target.value)}
                            placeholder="+91 98XXXXXX00"
                            className="w-full h-11 pl-9 pr-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[#475060] dark:text-slate-300 mb-1">
                          {lang === 'hi' ? 'स्थान / शहर / गांव' : 'Place / City / Village'} *
                        </label>
                        <div className="relative">
                          <MapPin className="w-4 h-4 text-[#78808E] absolute left-3 top-3.5" />
                          <input
                            required
                            value={place}
                            onChange={(e) => setPlace(e.target.value)}
                            placeholder={lang === 'hi' ? 'उदा. सेमरिया, रीवा' : 'e.g. Semariya'}
                            className="w-full h-11 pl-9 pr-3 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                          />
                        </div>
                      </div>
                    </div>
                  </>
                )}

                <div>
                  <label className="block text-xs font-medium text-[#475060] dark:text-slate-300 mb-1">
                    {lang === 'hi' ? 'Google (Gmail) / ईमेल पता' : 'Google (Gmail) / Email Address'} *
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-[#78808E] absolute left-3 top-3.5" />
                    <input
                      required
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@gmail.com"
                      className="w-full h-11 pl-9 pr-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                    />
                  </div>
                </div>

                {emailMode !== 'reset' && (
                  <div>
                    <label className="block text-xs font-medium text-[#475060] dark:text-slate-300 mb-1">
                      {lang === 'hi' ? 'पासवर्ड' : 'Password'} *
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-[#78808E] absolute left-3 top-3.5" />
                      <input
                        required
                        type="password"
                        autoComplete={emailMode === 'register' ? 'new-password' : 'current-password'}
                        minLength={6}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full h-11 pl-9 pr-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                      />
                    </div>
                  </div>
                )}

                {emailMode === 'login' && (
                  <div className="rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#E7E1D7] dark:border-[#2A2E35] px-3 py-2 text-[11px] text-[#5B6270] dark:text-slate-400">
                    {lang === 'hi'
                      ? 'यदि प्रोफ़ाइल विवरण (नाम, मोबाइल नंबर, स्थान) अधूरा है, तो लॉग इन के तुरंत बाद उन्हें पूरा करना अनिवार्य होगा।'
                      : 'If profile details (Name, Mobile, Place) are incomplete, you will be required to complete them right after sign-in.'}
                  </div>
                )}

                {emailMode === 'reset' && resetSent && (
                  <>
                    <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-900/60 px-3.5 py-2.5 text-[11px] text-emerald-900 dark:text-emerald-200 leading-relaxed space-y-1">
                      <div className="font-semibold flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {lang === 'hi'
                            ? 'Gmail पर पासवर्ड रीसेट लिंक / कोड भेज दिया गया है।'
                            : 'Password reset link / code sent to your Gmail.'}
                        </span>
                      </div>
                      <div>
                        {lang === 'hi'
                          ? 'आप सीधे Gmail में आए लिंक पर क्लिक करके पासवर्ड बदल सकते हैं, या नीचे उस लिंक / कोड को पेस्ट करके यहीं नया पासवर्ड सेट करें।'
                          : 'Tap the link in Gmail directly, or paste the code / link below to set your new password right here.'}
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#475060] dark:text-slate-300 mb-1">
                        {lang === 'hi' ? 'रीसेट कोड / OTP लिंक (Gmail से)' : 'Reset Code / Link (from Gmail)'} *
                      </label>
                      <input
                        required
                        value={resetCode}
                        onChange={(e) => setResetCode(e.target.value)}
                        placeholder={lang === 'hi' ? 'Gmail का रीसेट कोड या लिंक पेस्ट करें' : 'Paste reset code or link from Gmail'}
                        className="w-full h-11 px-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#475060] dark:text-slate-300 mb-1">
                        {lang === 'hi' ? 'नया पासवर्ड' : 'New Password'} *
                      </label>
                      <div className="relative">
                        <KeyRound className="w-4 h-4 text-[#78808E] absolute left-3 top-3.5" />
                        <input
                          required
                          type="password"
                          minLength={6}
                          value={newResetPassword}
                          onChange={(e) => setNewResetPassword(e.target.value)}
                          placeholder="••••••••"
                          className="w-full h-11 pl-9 pr-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#475060] dark:text-slate-300 mb-1">
                        {lang === 'hi' ? 'नए पासवर्ड की पुष्टि करें' : 'Confirm New Password'} *
                      </label>
                      <div className="relative">
                        <KeyRound className="w-4 h-4 text-[#78808E] absolute left-3 top-3.5" />
                        <input
                          required
                          type="password"
                          minLength={6}
                          value={confirmResetPassword}
                          onChange={(e) => setConfirmResetPassword(e.target.value)}
                          placeholder="••••••••"
                          className="w-full h-11 pl-9 pr-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
                        />
                      </div>
                    </div>
                  </>
                )}

                {errorText && (
                  <div className="rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 px-3.5 py-2.5 text-xs text-red-800 dark:text-red-200">
                    {errorText}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-11 rounded-xl bg-[#1E3A5F] hover:bg-[#142944] text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  {emailMode === 'login'
                    ? lang === 'hi' ? 'Gmail व पासवर्ड से लॉग इन करें' : 'Sign In with Gmail & Password'
                    : emailMode === 'register'
                      ? lang === 'hi' ? 'प्रोफ़ाइल के साथ खाता बनाएं' : 'Create Account & Continue'
                      : resetSent
                        ? lang === 'hi' ? 'नया पासवर्ड सेव करें' : 'Update Password'
                        : lang === 'hi' ? 'रीसेट कोड / लिंक भेजें' : 'Send Reset Code / Link'}
                </button>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#5B6270] dark:text-slate-400 pt-1">
                  {emailMode === 'login' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => { setErrorText(''); setEmailMode('register'); }}
                        className="text-[#1E3A5F] dark:text-[#C59D5F] font-medium hover:underline cursor-pointer"
                      >
                        {lang === 'hi' ? 'नए सदस्य? खाता बनाएं' : 'New here? Create Account'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setErrorText('');
                          setResetSent(false);
                          setResetCode('');
                          setEmailMode('reset');
                        }}
                        className="hover:underline cursor-pointer"
                      >
                        {tr(UI_TEXT.auth.forgotPassword, lang)}
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setErrorText('');
                          setResetSent(false);
                          setResetCode('');
                          setEmailMode('login');
                        }}
                        className="inline-flex items-center gap-1 text-[#1E3A5F] dark:text-[#C59D5F] font-medium hover:underline cursor-pointer"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        {lang === 'hi' ? 'वापस लॉग इन पर जाएं' : 'Back to Sign In'}
                      </button>
                      {emailMode === 'reset' && resetSent && (
                        <button
                          type="button"
                          disabled={resetResendCooldown > 0 || submitting}
                          onClick={() => void handleResendResetEmail()}
                          className="text-[#1E3A5F] dark:text-[#C59D5F] font-medium hover:underline cursor-pointer disabled:opacity-50"
                        >
                          {resetResendCooldown > 0
                            ? lang === 'hi'
                              ? `पुनः भेजें (${resetResendCooldown}s)`
                              : `Resend (${resetResendCooldown}s)`
                            : lang === 'hi'
                              ? 'कोड फिर से भेजें'
                              : 'Resend Email'}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </form>
            )}
          </div>

          {/* Privacy guarantee note: User ID displays Name + SMR ID only */}
          <div className="mt-4 flex items-center gap-2.5 text-sm text-[#475060] dark:text-slate-300 bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] rounded-xl p-3.5 shadow-xs">
            <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span className="leading-relaxed">
              {lang === 'hi'
                ? 'आपका खाता स्थायी रूप से सुरक्षित रहेगा। ऐप बंद करने पर भी लॉग इन बना रहेगा।'
                : 'Your account session is permanently saved and will remain signed in across app launches.'}
            </span>
          </div>

          <div className="mt-4 p-4 rounded-2xl bg-gradient-to-br from-emerald-50 to-green-50/80 dark:from-emerald-950/40 dark:to-green-950/30 border border-emerald-200 dark:border-emerald-800 text-center space-y-2.5 shadow-sm">
            <div className="text-sm font-bold text-emerald-900 dark:text-emerald-200 flex items-center justify-center gap-2">
              <Smartphone className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
              <span>{lang === 'hi' ? 'फोन में ऐप डाउनलोड / इंस्टॉल करें' : 'Download / Install App on Phone'}</span>
            </div>
            <p className="text-xs text-emerald-800/80 dark:text-emerald-300/80">
              {lang === 'hi' ? 'Chrome या किसी भी ब्राउज़र से ऐप को सीधे अपनी होम स्क्रीन पर लगाएं' : 'Add app directly to your home screen from Chrome or any browser'}
            </p>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-2 pt-1">
              <PWAInstallButton lang={lang} />
              <button
                type="button"
                onClick={() => {
                  try {
                    window.history.pushState({}, '', '/install');
                  } catch {}
                  window.dispatchEvent(new CustomEvent('semariya:open-install'));
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors cursor-pointer shadow-xs"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{lang === 'hi' ? 'डाउनलोड पेज खोलें (/install)' : 'Open Install Page'}</span>
              </button>
            </div>
          </div>
        </div>

        <p className="text-xs text-center text-[#78808E]">
          {tr(UI_TEXT.appName, lang)} · {lang === 'hi' ? 'सुरक्षित सदस्य मंच' : 'Secure Community Platform'}
        </p>
      </div>
    </div>
  );
};
