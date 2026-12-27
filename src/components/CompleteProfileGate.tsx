import React, { useState } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { updateProfile } from 'firebase/auth';
import { Loader2, LogOut, MapPin, Phone, ShieldCheck, User } from 'lucide-react';
import { auth, db } from '../lib/firebase';
import { savePhoneProfileHint } from '../lib/phoneProfileCache';
import { useApp } from './AppContext';

export const isRequiredProfileMissing = (
  profile: { fullName?: string; mobile?: string; address?: string } | null | undefined,
): boolean => {
  if (!profile) return false;
  const cleanName = (profile.fullName || '').trim();
  const nameMissing = !cleanName || cleanName.toLowerCase() === 'member' || cleanName.length < 2;
  const mobileDigits = (profile.mobile || '').replace(/\D/g, '');
  const mobileMissing = mobileDigits.length < 10;
  const cleanPlace = (profile.address || '').trim();
  const placeMissing = !cleanPlace || cleanPlace.length < 2;
  return nameMissing || mobileMissing || placeMissing;
};

export const CompleteProfileGate: React.FC = () => {
  const { firebaseUser, profile, profileSynced, lang, notify, refreshProfile, handleLogout } = useApp();
  const initialName =
    profile?.fullName && profile.fullName.trim().toLowerCase() !== 'member'
      ? profile.fullName.trim()
      : '';
  const [fullName, setFullName] = useState(initialName);
  const [mobile, setMobile] = useState((profile?.mobile || firebaseUser?.phoneNumber || '').trim());
  const [place, setPlace] = useState((profile?.address || '').trim());
  const [saving, setSaving] = useState(false);
  const [errorText, setErrorText] = useState('');

  if (!firebaseUser || !profile || !profileSynced || !isRequiredProfileMissing(profile)) {
    return null;
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorText('');
    const cleanName = fullName.trim().slice(0, 120);
    const cleanMobile = mobile.trim().slice(0, 25);
    const mobileDigits = cleanMobile.replace(/\D/g, '');
    const cleanPlace = place.trim().slice(0, 300);

    if (!cleanName || cleanName.toLowerCase() === 'member' || cleanName.length < 2) {
      setErrorText(
        lang === 'hi'
          ? 'कृपया अपना सही पूरा नाम दर्ज करें।'
          : 'Please enter your full name.',
      );
      return;
    }
    if (mobileDigits.length < 10) {
      setErrorText(
        lang === 'hi'
          ? 'कृपया सही 10 अंकों का मोबाइल नंबर दर्ज करें।'
          : 'Please enter a valid 10-digit mobile number.',
      );
      return;
    }
    if (!cleanPlace || cleanPlace.length < 2) {
      setErrorText(
        lang === 'hi'
          ? 'कृपया अपना स्थान / गांव / शहर दर्ज करें।'
          : 'Please enter your place / village / city.',
      );
      return;
    }

    setSaving(true);
    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'users', firebaseUser.uid), {
        fullName: cleanName,
        mobile: cleanMobile,
        address: cleanPlace,
        updatedAt: now,
      });
      await updateDoc(doc(db, 'publicProfiles', firebaseUser.uid), {
        fullName: cleanName,
        updatedAt: now,
      }).catch(() => {});
      if (auth.currentUser) {
        await updateProfile(auth.currentUser, { displayName: cleanName }).catch(() => {});
      }
      savePhoneProfileHint({
        mobile: cleanMobile,
        fullName: cleanName,
        address: cleanPlace,
      });
      await refreshProfile();
      notify(
        lang === 'hi'
          ? 'आपकी प्रोफ़ाइल सुरक्षित हो गई है!'
          : 'Your profile has been saved!',
        'success',
      );
    } catch (err) {
      console.error('Complete profile save error:', err);
      setErrorText(
        lang === 'hi'
          ? 'विवरण सेव नहीं हो सका। कृपया इंटरनेट जांचकर दोबारा प्रयास करें।'
          : 'Could not save details. Please check your connection and try again.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F8F9FA] dark:bg-[#101214] p-4">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#191C20] border border-[#E7E1D7] dark:border-[#2A2E35] p-6 sm:p-7 shadow-xl space-y-5">
        <div className="space-y-1.5 text-center">
          <div className="w-12 h-12 rounded-2xl bg-[#1E3A5F]/10 dark:bg-[#C59D5F]/15 text-[#1E3A5F] dark:text-[#E5CFA3] flex items-center justify-center mx-auto">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <h1 className="font-display text-2xl font-bold text-[#181B20] dark:text-white">
            {lang === 'hi' ? 'अपनी प्रोफ़ाइल पूरी करें' : 'Complete Your Profile'}
          </h1>
          <p className="text-xs text-[#5B6270] dark:text-slate-400 leading-relaxed">
            {lang === 'hi'
              ? 'आगे बढ़ने के लिए नाम, मोबाइल नंबर और स्थान भरना अनिवार्य है। अन्य सदस्यों को केवल आपका नाम और SMR ID दिखेगी, मोबाइल नंबर नहीं।'
              : 'Name, mobile number, and place are required to continue. Other members only see your Name and SMR ID, never your mobile number.'}
          </p>
          <div className="pt-1 flex flex-wrap items-center justify-center gap-1.5">
            {profile.memberCode && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#F0F4F8] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-xs font-mono font-semibold text-[#1E3A5F] dark:text-[#E5CFA3]">
                {lang === 'hi' ? 'User ID:' : 'User ID:'} {profile.memberCode}
              </span>
            )}
            {(profile.email || firebaseUser.email) && (
              <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-[#F8F9FA] dark:bg-[#121417] border border-[#E7E1D7] dark:border-[#2A2E35] text-[11px] text-[#5B6270] dark:text-slate-300">
                {profile.email || firebaseUser.email}
              </span>
            )}
          </div>
        </div>

        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#475060] dark:text-slate-300 mb-1.5">
              {lang === 'hi' ? 'पूरा नाम' : 'Full Name'} *
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-[#78808E] absolute left-3.5 top-3.5" />
              <input
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder={lang === 'hi' ? 'उदा. अमित मसीह' : 'e.g. Amit Masih'}
                className="w-full h-11 pl-10 pr-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#475060] dark:text-slate-300 mb-1.5">
              {lang === 'hi' ? 'मोबाइल नंबर (गोपनीय — सार्वजनिक नहीं दिखेगा)' : 'Mobile Number (Private — hidden from members)'} *
            </label>
            <div className="relative">
              <Phone className="w-4 h-4 text-[#78808E] absolute left-3.5 top-3.5" />
              <input
                required
                type="tel"
                inputMode="tel"
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
                placeholder="+91 98XXXXXX00"
                className="w-full h-11 pl-10 pr-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#475060] dark:text-slate-300 mb-1.5">
              {lang === 'hi' ? 'स्थान / गांव / शहर' : 'Place / Village / City'} *
            </label>
            <div className="relative">
              <MapPin className="w-4 h-4 text-[#78808E] absolute left-3.5 top-3.5" />
              <input
                required
                value={place}
                onChange={(e) => setPlace(e.target.value)}
                placeholder={lang === 'hi' ? 'उदा. सेमरिया, रीवा' : 'e.g. Semariya, Rewa'}
                className="w-full h-11 pl-10 pr-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#121417] border border-[#D9D3C7] dark:border-[#2E343C] text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]"
              />
            </div>
          </div>

          {errorText && (
            <div className="rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 px-3.5 py-2.5 text-xs text-red-800 dark:text-red-200">
              {errorText}
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            className="w-full h-11 rounded-xl bg-[#1E3A5F] hover:bg-[#142944] text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            {lang === 'hi' ? 'सेव करें और आगे बढ़ें' : 'Save & Continue'}
          </button>
        </form>

        <button
          type="button"
          onClick={() => void handleLogout()}
          className="w-full flex items-center justify-center gap-1.5 text-xs text-[#5B6270] dark:text-slate-400 hover:text-red-600 cursor-pointer pt-1"
        >
          <LogOut className="w-3.5 h-3.5" />
          {lang === 'hi' ? 'लॉग आउट करें' : 'Sign Out'}
        </button>
      </div>
    </div>
  );
};
