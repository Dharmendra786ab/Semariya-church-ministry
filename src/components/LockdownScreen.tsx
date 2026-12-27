import React, { useEffect, useRef, useState } from 'react';
import { signInWithPopup, signOut, type User } from 'firebase/auth';
import { Lock, LogOut, RefreshCw, ShieldCheck } from 'lucide-react';
import { auth, ensurePermanentAuthPersistence, googleProvider, SUPER_ADMIN_EMAIL } from '../lib/firebase';
import { suppressFocusShield } from './GlobalScreenshotShield';

interface LockdownScreenProps {
  lang: 'hi' | 'en';
  currentUser: User | null;
  onRefresh: () => Promise<void>;
  onLogout: () => Promise<void>;
  onSignedIn: (user: User) => void;
}

function getResolvedEmail(user: User | null | undefined): string {
  if (!user) return '';
  const direct = (user.email || '').trim().toLowerCase();
  if (direct) return direct;
  return (user.providerData?.find((p) => p?.email)?.email || '').trim().toLowerCase();
}

export const LockdownScreen: React.FC<LockdownScreenProps> = ({
  lang,
  currentUser,
  onRefresh,
  onLogout,
  onSignedIn,
}) => {
  const [refreshing, setRefreshing] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [errorText, setErrorText] = useState('');
  const inFlightRef = useRef(false);

  // Unlock immediately if Firebase already holds a Super Admin session
  useEffect(() => {
    if (auth.currentUser && getResolvedEmail(auth.currentUser) === SUPER_ADMIN_EMAIL.toLowerCase()) {
      onSignedIn(auth.currentUser);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      window.setTimeout(() => setRefreshing(false), 500);
    }
  };

  const handleSuperAdminSignIn = async () => {
    if (inFlightRef.current) return;
    suppressFocusShield(60000);
    inFlightRef.current = true;
    setSigningIn(true);
    setErrorText('');

    try {
      if (auth.currentUser && getResolvedEmail(auth.currentUser) === SUPER_ADMIN_EMAIL.toLowerCase()) {
        onSignedIn(auth.currentUser);
        return;
      }

      const res = await signInWithPopup(auth, googleProvider);
      if (getResolvedEmail(res.user) === SUPER_ADMIN_EMAIL.toLowerCase()) {
        void ensurePermanentAuthPersistence();
        onSignedIn(res.user);
      } else {
        await signOut(auth);
        setErrorText(
          lang === 'hi'
            ? 'केवल अधिकृत सुपर एडमिन खाता ही इस मोड में प्रवेश कर सकता है।'
            : 'Only the authorized Super Admin account can sign in during lockdown.',
        );
      }
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/cancelled-popup-request') return;

      if (code === 'auth/popup-closed-by-user') {
        await new Promise((r) => window.setTimeout(r, 800));
        if (auth.currentUser) {
          if (getResolvedEmail(auth.currentUser) === SUPER_ADMIN_EMAIL.toLowerCase()) {
            onSignedIn(auth.currentUser);
          } else {
            await signOut(auth);
            setErrorText(
              lang === 'hi'
                ? 'केवल अधिकृत सुपर एडमिन खाता ही इस मोड में प्रवेश कर सकता है।'
                : 'Only the authorized Super Admin account can sign in during lockdown.',
            );
          }
          return;
        }
        setErrorText(
          lang === 'hi'
            ? 'Google लॉग इन विंडो बंद हो गई। कृपया Google Chrome में खोलकर दोबारा प्रयास करें।'
            : 'Sign-in window closed. Please open in Google Chrome and try again.',
        );
      } else if (code === 'auth/popup-blocked') {
        setErrorText(
          lang === 'hi'
            ? 'ब्राउज़र ने पॉपअप रोक दिया। कृपया पॉपअप Allow करें और दोबारा दबाएं।'
            : 'Browser blocked the popup. Please allow popups and try again.',
        );
      } else if (code === 'auth/network-request-failed') {
        setErrorText(
          lang === 'hi'
            ? 'इंटरनेट कनेक्शन उपलब्ध नहीं है। लॉग इन के लिए इंटरनेट चालू करें।'
            : 'No internet connection. Please connect to sign in.',
        );
      } else {
        setErrorText(
          lang === 'hi'
            ? 'लॉग इन पूरा नहीं हो सका। कृपया पुनः प्रयास करें।'
            : 'Sign-in could not be completed. Please try again.',
        );
      }
    } finally {
      inFlightRef.current = false;
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#101318] text-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-2xl bg-[#181C24] border border-red-900/50 p-6 text-center space-y-5 shadow-xl">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-red-600/20 border border-red-500/40 flex items-center justify-center">
          <Lock className="w-7 h-7 text-red-400" />
        </div>

        <div className="space-y-1.5">
          <h1 className="text-xl font-bold text-white">
            {lang === 'hi' ? 'ऐप अस्थायी रूप से बंद है' : 'App Is Temporarily Locked'}
          </h1>
          <p className="text-xs text-slate-300 leading-relaxed">
            {lang === 'hi'
              ? 'सेमरिया चर्च मिनिस्ट्री अभी लॉकडाउन मोड में है। रखरखाव पूरा होने के बाद ऐप अपने आप सभी के लिए खुल जाएगा।'
              : 'Semariya Church Ministry is currently in lockdown mode. Access will resume once unlocked by administration.'}
          </p>
        </div>

        <div className="flex flex-col gap-2.5">
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void handleRefresh()}
            className="w-full h-10 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            {lang === 'hi' ? 'स्थिति पुनः जांचें' : 'Check Status'}
          </button>

          {currentUser && (
            <button
              type="button"
              onClick={() => void onLogout()}
              className="w-full h-9 rounded-xl border border-slate-700 hover:bg-white/5 text-slate-300 text-xs font-medium inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              {lang === 'hi' ? 'लॉग आउट करें' : 'Sign Out'}
            </button>
          )}
        </div>

        <div className="pt-4 border-t border-slate-800 space-y-2.5">
          <div className="text-[11px] text-slate-400 flex items-center justify-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
            <span>{lang === 'hi' ? 'सुपर एडमिन लॉग इन' : 'Super Admin Access'}</span>
          </div>

          {errorText && (
            <div className="rounded-lg bg-red-950/70 border border-red-800/80 px-3 py-2 text-[11px] text-red-200 leading-relaxed">
              {errorText}
            </div>
          )}

          <button
            type="button"
            disabled={signingIn}
            onClick={() => void handleSuperAdminSignIn()}
            className="w-full h-10 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
          >
            {signingIn
              ? lang === 'hi' ? 'लॉग इन हो रहा है...' : 'Signing in...'
              : lang === 'hi' ? 'Google से लॉग इन करें' : 'Sign in with Google'}
          </button>
        </div>
      </div>
    </div>
  );
};
