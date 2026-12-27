import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collection, doc, getDocs, limit, onSnapshot, query, setDoc, where } from 'firebase/firestore';
import {
  Copy,
  ExternalLink,
  Link2,
  LocateFixed,
  MapPin,
  Navigation,
  RefreshCw,
  Search,
  User,
  Users,
  X,
} from 'lucide-react';
import {
  AdvancedMarker,
  APIProvider,
  InfoWindow,
  Map as GoogleMap,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { db } from '../lib/firebase';
import { useApp } from '../components/AppContext';
import { UserAvatar } from '../components/UserAvatar';
import { DualLiveMap } from '../components/DualLiveMap';
import { suppressFocusShield } from '../components/GlobalScreenshotShield';
import type { UserLocation } from '../types/location';
import type { FriendRequest, PublicProfile } from '../types/models';

const MAPS_API_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';
const DEFAULT_COORDS = { lat: 23.8315, lng: 81.3792 }; // Semariya, MP default

interface LiveLocationMapModalProps {
  lang: 'hi' | 'en';
  onClose: () => void;
  friendUids?: Set<string>;
}

const MapCameraController: React.FC<{
  myUid?: string;
  selectedUser: UserLocation | null;
  myCoords: { lat: number; lng: number } | null;
  visibleLocations: UserLocation[];
  fitMode: 'both' | 'me' | 'selected' | 'all';
  fitTrigger: number;
}> = ({ myUid, selectedUser, myCoords, visibleLocations, fitMode, fitTrigger }) => {
  const map = useMap();
  const coreLib = useMapsLibrary('core');
  const mapsLib = useMapsLibrary('maps');
  const polylineRef = useRef<{ setPath: (p: { lat: number; lng: number }[]) => void; setMap: (m: unknown) => void } | null>(null);
  const [didAutoFit, setDidAutoFit] = useState(false);

  const mePos = useMemo(() => {
    if (myCoords) return { lat: myCoords.lat, lng: myCoords.lng };
    const found = myUid ? visibleLocations.find((l) => l.uid === myUid) : undefined;
    return found ? { lat: found.lat, lng: found.lng } : null;
  }, [myCoords, myUid, visibleLocations]);

  const targetPeer = useMemo(() => {
    if (selectedUser && (!myUid || selectedUser.uid !== myUid)) return selectedUser;
    return visibleLocations.find((l) => !myUid || l.uid !== myUid) || null;
  }, [selectedUser, myUid, visibleLocations]);

  // Draw live connecting dashed route line between User and Mitra on Google Maps
  useEffect(() => {
    if (!map || !mapsLib) return;
    if (mePos && targetPeer) {
      const path = [mePos, { lat: targetPeer.lat, lng: targetPeer.lng }];
      if (polylineRef.current) {
        polylineRef.current.setPath(path);
      } else {
        polylineRef.current = new mapsLib.Polyline({
          path,
          geodesic: true,
          strokeColor: '#16A34A',
          strokeOpacity: 0.9,
          strokeWeight: 3.5,
          map,
        });
      }
    } else if (polylineRef.current) {
      polylineRef.current.setMap(null);
      polylineRef.current = null;
    }
    return () => {
      if (polylineRef.current) {
        polylineRef.current.setMap(null);
        polylineRef.current = null;
      }
    };
  }, [map, mapsLib, mePos?.lat, mePos?.lng, targetPeer?.lat, targetPeer?.lng]);

  // Explicit camera actions (Both / Me / Selected / All)
  useEffect(() => {
    if (!map || !coreLib) return;
    if (fitMode === 'me' && mePos) {
      map.panTo(mePos);
      map.setZoom(16);
      return;
    }
    if ((fitMode === 'both' || fitMode === 'selected') && mePos && targetPeer) {
      const bounds = new coreLib.LatLngBounds();
      bounds.extend(mePos);
      bounds.extend({ lat: targetPeer.lat, lng: targetPeer.lng });
      map.fitBounds(bounds, { top: 64, right: 56, bottom: 56, left: 56 });
      return;
    }
    if (fitMode === 'selected' && selectedUser) {
      map.panTo({ lat: selectedUser.lat, lng: selectedUser.lng });
      map.setZoom(16);
      return;
    }
    if (fitMode === 'all' && visibleLocations.length > 0) {
      const bounds = new coreLib.LatLngBounds();
      if (mePos) bounds.extend(mePos);
      visibleLocations.forEach((loc) => bounds.extend({ lat: loc.lat, lng: loc.lng }));
      map.fitBounds(bounds, { top: 64, right: 56, bottom: 56, left: 56 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitTrigger, fitMode, selectedUser?.uid]);

  // Initial auto-fit once coordinates arrive so BOTH User & Mitra appear right away
  useEffect(() => {
    if (!map || didAutoFit || !coreLib) return;
    const pts: { lat: number; lng: number }[] = [];
    if (mePos) pts.push(mePos);
    visibleLocations.forEach((loc) => {
      if (!myUid || loc.uid !== myUid) pts.push({ lat: loc.lat, lng: loc.lng });
    });
    if (pts.length >= 2) {
      const bounds = new coreLib.LatLngBounds();
      pts.forEach((p) => bounds.extend(p));
      map.fitBounds(bounds, { top: 64, right: 56, bottom: 56, left: 56 });
      setDidAutoFit(true);
    } else if (pts.length === 1) {
      map.panTo(pts[0]);
      map.setZoom(15);
      setDidAutoFit(true);
    }
  }, [map, coreLib, didAutoFit, mePos, visibleLocations, myUid]);

  return null;
};

function formatLastSeen(iso: string | undefined, lang: 'hi' | 'en'): string {
  if (!iso) return '';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 90) return lang === 'hi' ? 'अभी लाइव' : 'Live now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return lang === 'hi' ? `${diffMin} मि. पहले` : `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return lang === 'hi' ? `${diffHr} घं. पहले` : `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return lang === 'hi' ? `${diffDays} दिन पहले` : `${diffDays}d ago`;
}

function isLiveLocationRecent(iso: string | undefined): boolean {
  if (!iso) return false;
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return false;
  return Date.now() - ts < 15 * 60 * 1000;
}

function calcDistanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatDistance(km: number, lang: 'hi' | 'en'): string {
  if (km < 1) {
    const meters = Math.max(10, Math.round(km * 1000));
    return lang === 'hi' ? `${meters} मी.` : `${meters} m`;
  }
  return lang === 'hi' ? `${km.toFixed(1)} कि.मी.` : `${km.toFixed(1)} km`;
}

function calcCompassDirection(lat1: number, lng1: number, lat2: number, lng2: number, lang: 'hi' | 'en'): string {
  const y = Math.sin(((lng2 - lng1) * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180);
  const x =
    Math.cos((lat1 * Math.PI) / 180) * Math.sin((lat2 * Math.PI) / 180) -
    Math.sin((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.cos(((lng2 - lng1) * Math.PI) / 180);
  const deg = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  const dirsHi = ['उत्तर', 'उत्तर-पूर्व', 'पूर्व', 'दक्षिण-पूर्व', 'दक्षिण', 'दक्षिण-पश्चिम', 'पश्चिम', 'उत्तर-पश्चिम'];
  const dirsEn = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round(deg / 45) % 8;
  return lang === 'hi' ? dirsHi[idx] : dirsEn[idx];
}

/**
 * Parse latitude & longitude from either plain "lat, lng" text
 * or a pasted Google Maps URL (@lat,lng, ?q=lat,lng, ll=lat,lng, !3dlat!4dlng).
 */
function parseCoordsInput(raw: string): { lat: number; lng: number } | null {
  const s = raw.trim();
  if (!s) return null;
  const patterns = [
    /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/,
    /[?&](?:q|query|ll|destination)=(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)/i,
    /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
    /^(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)$/,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m) {
      const lat = Number(m[1]);
      const lng = Number(m[2]);
      if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
        return { lat, lng };
      }
    }
  }
  return null;
}

export const LiveLocationMapModal: React.FC<LiveLocationMapModalProps> = ({
  lang,
  onClose,
  friendUids,
}) => {
  const { firebaseUser, profile, isSuperAdmin, notify } = useApp();
  const [allLocations, setAllLocations] = useState<UserLocation[]>([]);
  const [directoryProfiles, setDirectoryProfiles] = useState<PublicProfile[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [listFilter, setListFilter] = useState<'all' | 'live'>('all');
  const [internalFriendUids, setInternalFriendUids] = useState<Set<string>>(new Set());
  const [sharing, setSharing] = useState(true);
  const [myCoords, setMyCoords] = useState<{ lat: number; lng: number; accuracy?: number } | null>(null);
  const [selectedUser, setSelectedUser] = useState<UserLocation | null>(null);
  const [infoOpenUid, setInfoOpenUid] = useState<string | null>(null);
  const [fitMode, setFitMode] = useState<'both' | 'me' | 'selected' | 'all'>('both');
  const [fitTrigger, setFitTrigger] = useState(0);
  const [loadingGps, setLoadingGps] = useState(false);
  const [gpsError, setGpsError] = useState('');
  const [gpsDenied, setGpsDenied] = useState(false);
  const [mapsSdkFailed, setMapsSdkFailed] = useState(false);
  const [showManualInput, setShowManualInput] = useState(false);
  const [manualLink, setManualLink] = useState('');
  const watchIdRef = useRef<number | null>(null);

  // Detect Google Maps JS SDK auth / quota errors cleanly
  useEffect(() => {
    const prevAuthFailure = (window as unknown as { gm_authFailure?: () => void }).gm_authFailure;
    (window as unknown as { gm_authFailure?: () => void }).gm_authFailure = () => {
      setMapsSdkFailed(true);
      if (typeof prevAuthFailure === 'function') prevAuthFailure();
    };
    const handleQuotaEvent = () => setMapsSdkFailed(true);
    window.addEventListener('gmp-quota-exceeded', handleQuotaEvent);
    return () => {
      window.removeEventListener('gmp-quota-exceeded', handleQuotaEvent);
      (window as unknown as { gm_authFailure?: () => void }).gm_authFailure = prevAuthFailure;
    };
  }, []);

  // 1. Subscribe to accepted friend requests if friendUids not fully provided
  useEffect(() => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;
    const unsub1 = onSnapshot(
      query(
        collection(db, 'friendRequests'),
        where('senderId', '==', uid),
        where('status', '==', 'accepted'),
        limit(200),
      ),
      (snap) => {
        const set = new Set<string>();
        snap.forEach((d) => {
          const req = d.data() as FriendRequest;
          if (req.receiverId) set.add(req.receiverId);
        });
        setInternalFriendUids((prev) => {
          const next = new Set(prev);
          set.forEach((id) => next.add(id));
          return next;
        });
      },
      () => {},
    );

    const unsub2 = onSnapshot(
      query(
        collection(db, 'friendRequests'),
        where('receiverId', '==', uid),
        where('status', '==', 'accepted'),
        limit(200),
      ),
      (snap) => {
        const set = new Set<string>();
        snap.forEach((d) => {
          const req = d.data() as FriendRequest;
          if (req.senderId) set.add(req.senderId);
        });
        setInternalFriendUids((prev) => {
          const next = new Set(prev);
          set.forEach((id) => next.add(id));
          return next;
        });
      },
      () => {},
    );

    return () => {
      unsub1();
      unsub2();
    };
  }, [firebaseUser]);

  const activeFriendSet = useMemo(() => {
    const merged = new Set<string>(friendUids || []);
    internalFriendUids.forEach((id) => merged.add(id));
    return merged;
  }, [friendUids, internalFriendUids]);

  const publishLocation = useCallback(
    (lat: number, lng: number, accuracy?: number) => {
      setMyCoords({ lat, lng, accuracy });
      setGpsError('');
      setGpsDenied(false);
      if (!firebaseUser || !profile) return;
      const now = new Date().toISOString();
      const payload: UserLocation = {
        uid: firebaseUser.uid,
        fullName: (profile.fullName || firebaseUser.email || 'Member').slice(0, 120),
        avatarUrl: (profile.avatarUrl || '').slice(0, 500),
        role: profile.role || 'member',
        lat,
        lng,
        ...(typeof accuracy === 'number' && Number.isFinite(accuracy) ? { accuracy } : {}),
        updatedAt: now,
      };
      setDoc(doc(db, 'userLocations', firebaseUser.uid), payload, { merge: true }).catch(() => {});
      // Auto-focus own live pin if nothing else is selected
      setSelectedUser((prev) => (prev && prev.uid !== firebaseUser.uid ? prev : payload));
    },
    [firebaseUser, profile],
  );

  const stopGpsWatch = useCallback(() => {
    if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  }, []);

  const startGpsWatch = useCallback(() => {
    stopGpsWatch();
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        publishLocation(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
      },
      () => {},
      { enableHighAccuracy: false, timeout: 25000, maximumAge: 15000 },
    );
  }, [publishLocation, stopGpsWatch]);

  // Direct GPS requester (callable directly from button click to preserve user-gesture token on Android/iOS!)
  const requestLiveGps = useCallback(
    (isManualRetry = false) => {
      suppressFocusShield(30000);
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        setGpsDenied(false);
        setGpsError(
          lang === 'hi'
            ? 'इस डिवाइस में GPS लोकेशन उपलब्ध नहीं है।'
            : 'GPS geolocation is not supported on this device.',
        );
        return;
      }

      setLoadingGps(true);
      setGpsError('');

      const handleSuccess = (pos: GeolocationPosition) => {
        setLoadingGps(false);
        setGpsDenied(false);
        setShowManualInput(false);
        publishLocation(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
        startGpsWatch();
        if (isManualRetry) {
          notify(
            lang === 'hi' ? 'आपकी लाइव लोकेशन मिल गई!' : 'Your live location is active!',
            'success',
          );
        }
      };

      const handleFinalFailure = (err: GeolocationPositionError) => {
        setLoadingGps(false);
        if (err.code === err.PERMISSION_DENIED) {
          setGpsDenied(true);
          setGpsError(
            lang === 'hi'
              ? 'GPS अनुमति अभी बंद है। ब्राउज़र में ऊपर 🔒/सेटिंग्स दबाकर Location → Allow करें, फिर "पुनः प्रयास" दबाएं।'
              : 'Location permission is blocked. Tap the lock/settings icon in your browser bar → Location → Allow, then tap Retry.',
          );
        } else if (err.code === err.TIMEOUT) {
          setGpsDenied(false);
          setGpsError(
            lang === 'hi'
              ? 'GPS सिग्नल नहीं मिला। मोबाइल की Location (GPS) चालू करके पुनः प्रयास करें।'
              : 'GPS signal timed out. Turn on device Location (GPS) and try again.',
          );
        } else {
          setGpsDenied(false);
          setGpsError(
            lang === 'hi'
              ? 'वर्तमान लोकेशन नहीं मिल सकी। कृपया मोबाइल की Location (GPS) ऑन करें।'
              : 'Unable to fetch location. Please turn on device GPS.',
          );
        }
      };

      // Step 1: Try precise GPS first; if timeout/unavailable, automatically fall back to network/coarse GPS!
      navigator.geolocation.getCurrentPosition(
        handleSuccess,
        (firstErr) => {
          if (firstErr.code === firstErr.PERMISSION_DENIED) {
            handleFinalFailure(firstErr);
            return;
          }
          navigator.geolocation.getCurrentPosition(handleSuccess, handleFinalFailure, {
            enableHighAccuracy: false,
            timeout: 15000,
            maximumAge: 60000,
          });
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
      );
    },
    [lang, notify, publishLocation, startGpsWatch],
  );

  // 2. Automatically start GPS on open when sharing is ON
  useEffect(() => {
    if (!firebaseUser || !profile || !sharing) {
      stopGpsWatch();
      return;
    }
    requestLiveGps(false);
    return () => stopGpsWatch();
  }, [firebaseUser, profile, sharing, requestLiveGps, stopGpsWatch]);

  // Also watch browser permission state changes (if user enables Location in settings and switches back!)
  useEffect(() => {
    if (!sharing || typeof navigator === 'undefined' || !navigator.permissions?.query) return;
    let statusObj: PermissionStatus | null = null;
    let cancelled = false;
    navigator.permissions
      .query({ name: 'geolocation' as PermissionName })
      .then((status) => {
        if (cancelled) return;
        statusObj = status;
        status.onchange = () => {
          if (status.state === 'granted') {
            requestLiveGps(false);
          }
        };
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (statusObj) statusObj.onchange = null;
    };
  }, [sharing, requestLiveGps]);

  const copyAppLinkForChrome = async () => {
    const url = window.location.origin;
    let ok = false;
    try {
      await navigator.clipboard?.writeText(url);
      ok = true;
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    notify(
      ok
        ? lang === 'hi'
          ? 'ऐप लिंक कॉपी हो गया! Chrome में खोलकर Location Allow करें।'
          : 'App link copied! Open it in Chrome and allow Location.'
        : url,
      ok ? 'success' : 'info',
    );
  };

  const handleApplyManualLocation = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseCoordsInput(manualLink);
    if (!parsed) {
      notify(
        lang === 'hi'
          ? 'कृपया सही निर्देशांक (जैसे 23.8315, 81.3792) या Google Maps लिंक पेस्ट करें।'
          : 'Please paste valid coordinates (e.g. 23.8315, 81.3792) or a Google Maps link.',
        'error',
      );
      return;
    }
    publishLocation(parsed.lat, parsed.lng, 25);
    setManualLink('');
    setShowManualInput(false);
    notify(
      lang === 'hi' ? 'आपकी लोकेशन मैप पर अपडेट हो गई!' : 'Your location is updated on Google Maps!',
      'success',
    );
  };

  // 3. Load member directory once so users can search friends (and all members silently when authorized)
  useEffect(() => {
    if (!firebaseUser) return;
    let cancelled = false;
    getDocs(query(collection(db, 'publicProfiles'), where('status', '!=', 'deleted'), limit(300)))
      .then((snap) => {
        if (cancelled) return;
        const list: PublicProfile[] = [];
        snap.forEach((d) => {
          const p = d.data() as PublicProfile;
          if (p && p.uid) list.push(p);
        });
        setDirectoryProfiles(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [firebaseUser]);

  // 4. Listen to user locations from Firestore (keep last-known so searched users are always findable!)
  useEffect(() => {
    if (!firebaseUser) return;
    const unsub = onSnapshot(
      query(collection(db, 'userLocations'), limit(300)),
      (snap) => {
        const list: UserLocation[] = [];
        snap.forEach((d) => {
          const data = d.data() as UserLocation;
          if (data && typeof data.lat === 'number' && typeof data.lng === 'number') {
            list.push(data);
          }
        });
        list.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
        setAllLocations(list);
      },
      (err) => {
        console.warn('Live locations listener warning:', err);
      },
    );
    return () => unsub();
  }, [firebaseUser]);

  // 5. Visibility filtering (kept strictly under the hood without exposing role labels)
  const visibleLocations = useMemo(() => {
    return allLocations.filter((u) => {
      if (isSuperAdmin) return true;
      if (u.uid === firebaseUser?.uid) return true;
      return activeFriendSet.has(u.uid);
    });
  }, [allLocations, isSuperAdmin, firebaseUser?.uid, activeFriendSet]);

  const locationByUid = useMemo(() => {
    const map = new Map<string, UserLocation>();
    visibleLocations.forEach((loc) => map.set(loc.uid, loc));
    return map;
  }, [visibleLocations]);

  // Unified searchable directory (combines live/last-known locations + directory profiles)
  const allDirectoryRows = useMemo(() => {
    const myUid = firebaseUser?.uid;
    const byUid = new Map<
      string,
      {
        uid: string;
        fullName: string;
        avatarUrl?: string;
        location: UserLocation | null;
        isLiveNow: boolean;
        isMe: boolean;
        isFriend: boolean;
      }
    >();

    // Seed from allowed directory profiles
    for (const p of directoryProfiles) {
      if (!isSuperAdmin && p.uid !== myUid && !activeFriendSet.has(p.uid)) continue;
      const loc = locationByUid.get(p.uid) || null;
      byUid.set(p.uid, {
        uid: p.uid,
        fullName: p.fullName || loc?.fullName || 'Member',
        avatarUrl: p.avatarUrl || loc?.avatarUrl,
        location: loc,
        isLiveNow: isLiveLocationRecent(loc?.updatedAt),
        isMe: p.uid === myUid,
        isFriend: activeFriendSet.has(p.uid),
      });
    }

    // Merge any locations whose profile wasn't in directoryProfiles
    for (const loc of visibleLocations) {
      if (byUid.has(loc.uid)) continue;
      byUid.set(loc.uid, {
        uid: loc.uid,
        fullName: loc.fullName || 'Member',
        avatarUrl: loc.avatarUrl,
        location: loc,
        isLiveNow: isLiveLocationRecent(loc.updatedAt),
        isMe: loc.uid === myUid,
        isFriend: activeFriendSet.has(loc.uid),
      });
    }

    // Ensure self is always searchable if GPS or profile exists
    if (myUid && !byUid.has(myUid) && profile) {
      const myLoc = locationByUid.get(myUid) || null;
      byUid.set(myUid, {
        uid: myUid,
        fullName: profile.fullName || firebaseUser?.email || 'You',
        avatarUrl: profile.avatarUrl,
        location: myLoc,
        isLiveNow: isLiveLocationRecent(myLoc?.updatedAt),
        isMe: true,
        isFriend: false,
      });
    }

    return Array.from(byUid.values()).sort((a, b) => {
      if (a.isMe !== b.isMe) return a.isMe ? -1 : 1;
      if (a.isLiveNow !== b.isLiveNow) return a.isLiveNow ? -1 : 1;
      const aHas = Boolean(a.location);
      const bHas = Boolean(b.location);
      if (aHas !== bHas) return aHas ? -1 : 1;
      if (aHas && bHas) {
        const cmp = (b.location!.updatedAt || '').localeCompare(a.location!.updatedAt || '');
        if (cmp !== 0) return cmp;
      }
      return a.fullName.localeCompare(b.fullName);
    });
  }, [directoryProfiles, visibleLocations, locationByUid, isSuperAdmin, firebaseUser?.uid, firebaseUser?.email, profile, activeFriendSet]);

  const liveCount = useMemo(
    () => allDirectoryRows.filter((r) => r.location !== null).length,
    [allDirectoryRows],
  );

  const filteredDirectoryRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allDirectoryRows.filter((r) => {
      if (listFilter === 'live' && !r.location) return false;
      if (!q) return true;
      return r.fullName.toLowerCase().includes(q);
    });
  }, [allDirectoryRows, searchQuery, listFilter]);

  const myEffectiveCoords = useMemo(() => {
    if (myCoords) return { lat: myCoords.lat, lng: myCoords.lng };
    const meLoc = firebaseUser?.uid ? visibleLocations.find((u) => u.uid === firebaseUser.uid) : null;
    return meLoc ? { lat: meLoc.lat, lng: meLoc.lng } : null;
  }, [myCoords, firebaseUser?.uid, visibleLocations]);

  const activePeerTarget = useMemo(() => {
    if (selectedUser && selectedUser.uid !== firebaseUser?.uid) {
      return visibleLocations.find((u) => u.uid === selectedUser.uid) || selectedUser;
    }
    return visibleLocations.find((u) => u.uid !== firebaseUser?.uid) || null;
  }, [selectedUser, visibleLocations, firebaseUser?.uid]);

  const liveDistanceInfo = useMemo(() => {
    if (!myEffectiveCoords || !activePeerTarget) return null;
    const km = calcDistanceKm(
      myEffectiveCoords.lat,
      myEffectiveCoords.lng,
      activePeerTarget.lat,
      activePeerTarget.lng,
    );
    const dir = calcCompassDirection(
      myEffectiveCoords.lat,
      myEffectiveCoords.lng,
      activePeerTarget.lat,
      activePeerTarget.lng,
      lang,
    );
    return {
      km,
      label: formatDistance(km, lang),
      dir,
    };
  }, [myEffectiveCoords, activePeerTarget, lang]);

  const activeFocusUser = useMemo(() => {
    if (selectedUser) {
      return visibleLocations.find((u) => u.uid === selectedUser.uid) || selectedUser;
    }
    const me = visibleLocations.find((u) => u.uid === firebaseUser?.uid);
    return me || visibleLocations[0] || null;
  }, [selectedUser, visibleLocations, firebaseUser?.uid]);

  const focusCoords = activeFocusUser
    ? { lat: activeFocusUser.lat, lng: activeFocusUser.lng }
    : myCoords || DEFAULT_COORDS;

  const canUseInteractiveGoogleMap = Boolean(MAPS_API_KEY) && !mapsSdkFailed;
  const googleMapsOpenUrl = `https://www.google.com/maps/search/?api=1&query=${focusCoords.lat},${focusCoords.lng}`;
  const googleMapsDirectionsUrl =
    myEffectiveCoords && activePeerTarget
      ? `https://www.google.com/maps/dir/?api=1&origin=${myEffectiveCoords.lat},${myEffectiveCoords.lng}&destination=${activePeerTarget.lat},${activePeerTarget.lng}`
      : `https://www.google.com/maps/dir/?api=1&destination=${focusCoords.lat},${focusCoords.lng}`;

  const handleSelectMember = (u: UserLocation) => {
    setSelectedUser(u);
    setInfoOpenUid(u.uid);
    setFitMode(u.uid === firebaseUser?.uid ? 'me' : 'selected');
    setFitTrigger((t) => t + 1);
  };

  const triggerFitBoth = () => {
    setFitMode('both');
    setFitTrigger((t) => t + 1);
  };

  const triggerFitMe = () => {
    setFitMode('me');
    setFitTrigger((t) => t + 1);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-no-swipe="true"
      className="fixed inset-0 z-[130] bg-black/85 backdrop-blur-md flex items-center justify-center p-1.5 sm:p-5"
    >
      <div className="w-full max-w-5xl rounded-2xl sm:rounded-3xl bg-[#16191D] border border-[#2C333B] overflow-hidden shadow-2xl flex flex-col h-[94vh] sm:h-[90vh]">
        {/* Clean Compact Header */}
        <div className="px-3 sm:px-4 py-2.5 border-b border-[#2C333B] flex items-center justify-between gap-2 bg-[#121519] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-8 h-8 rounded-full bg-[#16A34A] flex items-center justify-center shadow-md shrink-0 ring-2 ring-emerald-400/30">
              <span className="w-5 h-5 rounded-full bg-white flex items-center justify-center">
                <MapPin className="w-3.5 h-3.5 text-[#DC2626] fill-[#FEE2E2]" />
              </span>
            </span>
            <h3 className="text-sm sm:text-base font-bold text-white truncate">
              {lang === 'hi' ? 'Google Maps लाइव लोकेशन' : 'Google Maps Live Location'}
            </h3>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => requestLiveGps(true)}
              className="p-2 rounded-xl bg-white/5 hover:bg-white/15 text-emerald-300 hover:text-white cursor-pointer transition-colors"
              title={lang === 'hi' ? 'GPS रीफ्रेश करें' : 'Refresh GPS'}
              aria-label={lang === 'hi' ? 'GPS रीफ्रेश करें' : 'Refresh GPS'}
            >
              <RefreshCw className={`w-4 h-4 ${loadingGps ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => setSharing((s) => !s)}
              className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-[11px] sm:text-xs font-bold cursor-pointer transition-colors ${
                sharing ? 'bg-[#16A34A] text-white' : 'bg-red-900/60 text-red-200'
              }`}
            >
              {sharing
                ? lang === 'hi'
                  ? 'मेरी लोकेशन शेयर है'
                  : 'Sharing Active'
                : lang === 'hi'
                  ? 'शेयरिंग बंद है'
                  : 'Sharing Paused'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white cursor-pointer transition-colors"
              aria-label={lang === 'hi' ? 'बंद करें' : 'Close'}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* GPS Alert & Direct Retry / Help Card */}
        {gpsError && (
          <div className="mx-2.5 mt-2 px-3 py-2.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-xs text-amber-100 space-y-2 shrink-0">
            <div className="flex items-start justify-between gap-2">
              <span className="leading-snug">{gpsError}</span>
              <button
                type="button"
                onClick={() => requestLiveGps(true)}
                disabled={loadingGps}
                className="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-[11px] font-bold shrink-0 cursor-pointer disabled:opacity-60 inline-flex items-center gap-1"
              >
                <RefreshCw className={`w-3 h-3 ${loadingGps ? 'animate-spin' : ''}`} />
                {lang === 'hi' ? 'पुनः प्रयास' : 'Retry'}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              {gpsDenied && (
                <button
                  type="button"
                  onClick={() => void copyAppLinkForChrome()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[11px] font-medium cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  {lang === 'hi' ? 'Chrome में खोलने हेतु लिंक कॉपी' : 'Copy Link for Chrome'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowManualInput((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600/80 hover:bg-emerald-500 text-white text-[11px] font-bold cursor-pointer"
              >
                <Link2 className="w-3 h-3" />
                {lang === 'hi' ? 'लिंक से लोकेशन सेट करें' : 'Set from Maps Link'}
              </button>
              <a
                href="https://www.google.com/maps/search/?api=1&query=My+Location"
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => suppressFocusShield(15000)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-emerald-300 text-[11px] font-medium"
              >
                <ExternalLink className="w-3 h-3" />
                {lang === 'hi' ? 'Google Maps में देखें' : 'Open My Location'}
              </a>
            </div>
            {showManualInput && (
              <form onSubmit={handleApplyManualLocation} className="flex items-center gap-2 pt-1">
                <input
                  type="text"
                  value={manualLink}
                  onChange={(e) => setManualLink(e.target.value)}
                  placeholder={
                    lang === 'hi'
                      ? 'Google Maps लिंक या lat, lng पेस्ट करें...'
                      : 'Paste Google Maps link or lat, lng...'
                  }
                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-black/40 border border-white/20 text-white text-xs placeholder:text-slate-400 outline-none focus:border-emerald-400"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold cursor-pointer shrink-0"
                >
                  {lang === 'hi' ? 'सेट करें' : 'Set'}
                </button>
              </form>
            )}
          </div>
        )}

        {/* Map Body + Sidebar */}
        <div className="flex-1 flex flex-col lg:flex-row min-h-0 bg-[#0B0D10] mt-1">
          {/* Searchable Members / Friends Sidebar */}
          <div
            className={`w-full lg:w-80 border-b lg:border-b-0 lg:border-r border-[#2C333B] bg-[#13161A] flex flex-col ${
              searchQuery.trim() ? 'max-h-[36vh]' : 'max-h-[28vh]'
            } lg:max-h-none overflow-y-auto shrink-0`}
          >
            <div className="p-2.5 border-b border-[#2C333B] space-y-2 sticky top-0 bg-[#13161A] z-10">
              {/* Search Box */}
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={lang === 'hi' ? 'नाम खोजें और लोकेशन देखें...' : 'Search name to locate...'}
                  className="w-full h-8 pl-8 pr-7 rounded-lg bg-white/8 border border-white/15 text-xs text-white placeholder:text-slate-400 outline-none focus:border-emerald-400"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="p-1 rounded text-slate-400 hover:text-white absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
                    aria-label="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              {/* Filter Tabs */}
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setListFilter('all')}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold cursor-pointer transition-colors ${
                      listFilter === 'all'
                        ? 'bg-[#16A34A] text-white'
                        : 'bg-white/5 text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    {lang === 'hi' ? `सभी (${allDirectoryRows.length})` : `All (${allDirectoryRows.length})`}
                  </button>
                  <button
                    type="button"
                    onClick={() => setListFilter('live')}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold cursor-pointer transition-colors ${
                      listFilter === 'live'
                        ? 'bg-[#16A34A] text-white'
                        : 'bg-white/5 text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    {lang === 'hi' ? `लोकेशन वाले (${liveCount})` : `Located (${liveCount})`}
                  </button>
                </div>
                {loadingGps && <span className="text-emerald-400 text-[10px] font-semibold animate-pulse">GPS...</span>}
              </div>
            </div>

            <div className="p-2 space-y-1.5">
              {filteredDirectoryRows.map((row) => {
                const u = row.location;
                const isSelected = Boolean(u && activeFocusUser?.uid === u.uid);
                return (
                  <button
                    key={row.uid}
                    type="button"
                    onClick={() => {
                      if (u) {
                        handleSelectMember(u);
                      } else {
                        notify(
                          lang === 'hi'
                            ? `${row.fullName} ने अभी लाइव लोकेशन शेयर नहीं की है।`
                            : `${row.fullName} has not shared live location yet.`,
                          'info',
                        );
                      }
                    }}
                    className={`w-full text-left p-2 rounded-xl flex items-center gap-2.5 cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-emerald-600/25 border border-emerald-500'
                        : u
                          ? 'bg-white/5 hover:bg-white/10 border border-transparent'
                          : 'bg-white/[0.02] hover:bg-white/5 border border-transparent opacity-80'
                    }`}
                  >
                    <div className="relative shrink-0">
                      <UserAvatar name={row.fullName} avatarUrl={row.avatarUrl} size="sm" />
                      <span
                        className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-[#13161A] ${
                          row.isLiveNow
                            ? 'bg-emerald-400 animate-pulse'
                            : u
                              ? 'bg-[#DC2626]'
                              : 'bg-slate-600'
                        }`}
                        aria-hidden="true"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold text-white truncate flex items-center gap-1.5">
                        <span className="truncate">{row.fullName}</span>
                        {row.isMe && (
                          <span className="text-[9px] bg-emerald-500/20 text-emerald-300 px-1.5 rounded shrink-0">
                            {lang === 'hi' ? 'आप' : 'You'}
                          </span>
                        )}
                        {!row.isMe && row.isFriend && (
                          <span className="text-[9px] bg-blue-500/20 text-blue-300 px-1.5 rounded shrink-0">
                            {lang === 'hi' ? 'मित्र' : 'Mitra'}
                          </span>
                        )}
                      </div>
                      {u ? (
                        <div className="text-[10px] text-slate-400 flex items-center justify-between gap-1 mt-0.5">
                          <span className="font-mono truncate">
                            {!row.isMe && myEffectiveCoords
                              ? `${formatDistance(
                                  calcDistanceKm(myEffectiveCoords.lat, myEffectiveCoords.lng, u.lat, u.lng),
                                  lang,
                                )} · ${calcCompassDirection(
                                  myEffectiveCoords.lat,
                                  myEffectiveCoords.lng,
                                  u.lat,
                                  u.lng,
                                  lang,
                                )}`
                              : `${u.lat.toFixed(4)}, ${u.lng.toFixed(4)}`}
                          </span>
                          <span
                            className={`shrink-0 font-medium ${
                              row.isLiveNow ? 'text-emerald-400' : 'text-amber-300'
                            }`}
                          >
                            {formatLastSeen(u.updatedAt, lang)}
                          </span>
                        </div>
                      ) : (
                        <div className="text-[10px] text-slate-500 mt-0.5">
                          {lang === 'hi' ? 'अभी लोकेशन शेयर नहीं है' : 'Location not shared yet'}
                        </div>
                      )}
                    </div>
                    {u && (
                      <a
                        href={`https://www.google.com/maps/search/?api=1&query=${u.lat},${u.lng}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => {
                          e.stopPropagation();
                          suppressFocusShield(10000);
                        }}
                        className="p-1.5 rounded-lg bg-white/10 hover:bg-[#16A34A] text-slate-300 hover:text-white shrink-0"
                        title={lang === 'hi' ? 'Google Maps में खोलें' : 'Open in Google Maps'}
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </button>
                );
              })}
              {filteredDirectoryRows.length === 0 && (
                <div className="px-3 py-3 text-center text-[11px] text-slate-400">
                  {searchQuery.trim()
                    ? lang === 'hi'
                      ? `"${searchQuery}" से कोई सदस्य नहीं मिला।`
                      : `No user found matching "${searchQuery}".`
                    : lang === 'hi'
                      ? 'अभी कोई सक्रिय लाइव लोकेशन उपलब्ध नहीं है।'
                      : 'No live location available yet.'}
                </div>
              )}
            </div>
          </div>

          {/* Google Maps View */}
          <div className="flex-1 relative min-h-[300px] flex flex-col">
            {/* Live User + Mitra Status & One-Tap Fit Bar */}
            <div className="px-2.5 sm:px-3 py-2 bg-[#121519]/95 border-b border-[#2C333B] flex flex-wrap items-center justify-between gap-2 text-xs z-10 shrink-0">
              <div className="flex items-center gap-1.5 min-w-0 text-white">
                <span className="w-5 h-5 rounded-full bg-white flex items-center justify-center shrink-0">
                  <MapPin className="w-3.5 h-3.5 text-[#DC2626] fill-[#FEE2E2]" />
                </span>
                {myEffectiveCoords && activePeerTarget && liveDistanceInfo ? (
                  <span className="font-bold truncate text-[11px] sm:text-xs">
                    <span className="text-emerald-400">{lang === 'hi' ? 'आप' : 'You'}</span>
                    <span className="mx-1 text-slate-400">↔</span>
                    <span className="text-red-300">{activePeerTarget.fullName.split(' ')[0]}</span>
                    <span className="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">
                      {liveDistanceInfo.label} · {liveDistanceInfo.dir}
                    </span>
                  </span>
                ) : (
                  <span className="font-bold truncate text-[11px] sm:text-xs">
                    {activeFocusUser
                      ? activeFocusUser.uid === firebaseUser?.uid
                        ? lang === 'hi'
                          ? `आपकी लाइव लोकेशन (${activeFocusUser.fullName})`
                          : `Your Live Location (${activeFocusUser.fullName})`
                        : activeFocusUser.fullName
                      : myCoords
                        ? lang === 'hi'
                          ? 'आपकी वर्तमान GPS लोकेशन'
                          : 'Your Current GPS Location'
                        : lang === 'hi'
                          ? 'लाइव लोकेशन मैप'
                          : 'Live Location Map'}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {myEffectiveCoords && activePeerTarget && (
                  <button
                    type="button"
                    onClick={triggerFitBoth}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-700/80 hover:bg-emerald-600 text-white text-[11px] font-bold cursor-pointer transition-colors"
                    title={lang === 'hi' ? 'आप और मित्र दोनों को एक साथ देखें' : 'Show both You and Mitra'}
                  >
                    <Users className="w-3 h-3" />
                    {lang === 'hi' ? 'दोनों देखें' : 'Both'}
                  </button>
                )}
                {myEffectiveCoords && (
                  <button
                    type="button"
                    onClick={triggerFitMe}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-emerald-300 text-[11px] font-bold cursor-pointer transition-colors"
                    title={lang === 'hi' ? 'मेरी लाइव लोकेशन' : 'My Location'}
                  >
                    <LocateFixed className="w-3 h-3" />
                    <span className="hidden sm:inline">{lang === 'hi' ? 'मैं' : 'Me'}</span>
                  </button>
                )}
                <a
                  href={googleMapsDirectionsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => suppressFocusShield(10000)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-[11px] font-bold transition-colors"
                >
                  <Navigation className="w-3 h-3" />
                  {lang === 'hi' ? 'रास्ता देखें' : 'Directions'}
                </a>
                <a
                  href={googleMapsOpenUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => suppressFocusShield(10000)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[11px] font-medium transition-colors"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span className="hidden sm:inline">Google Maps</span>
                </a>
              </div>
            </div>

            <div className="flex-1 relative min-h-[280px] h-full">
              {canUseInteractiveGoogleMap ? (
                <APIProvider
                  apiKey={MAPS_API_KEY}
                  language={lang}
                  region="IN"
                  onError={() => setMapsSdkFailed(true)}
                >
                  <GoogleMap
                    defaultCenter={focusCoords}
                    defaultZoom={14}
                    mapId="DEMO_MAP_ID"
                    internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                    className="w-full h-full"
                    gestureHandling="greedy"
                    disableDefaultUI={false}
                  >
                    <MapCameraController
                      myUid={firebaseUser?.uid}
                      selectedUser={activeFocusUser}
                      myCoords={myCoords}
                      visibleLocations={visibleLocations}
                      fitMode={fitMode}
                      fitTrigger={fitTrigger}
                    />
                    {visibleLocations.map((u) => {
                      const isMe = u.uid === firebaseUser?.uid;
                      return (
                        <React.Fragment key={u.uid}>
                          <AdvancedMarker
                            position={{ lat: u.lat, lng: u.lng }}
                            onClick={() => handleSelectMember(u)}
                          >
                            <div className="relative flex flex-col items-center cursor-pointer select-none">
                              <div
                                className={`px-2 py-0.5 rounded-md text-white text-[10px] font-bold shadow-md whitespace-nowrap mb-1 ${
                                  isMe ? 'bg-[#16A34A]' : 'bg-[#DC2626]'
                                }`}
                              >
                                {u.fullName.split(' ')[0]} {isMe ? (lang === 'hi' ? '(आप)' : '(You)') : ''}
                              </div>
                              <div
                                className={`w-9 h-9 rounded-full border-2 border-white flex items-center justify-center shadow-lg overflow-hidden ${
                                  isMe ? 'bg-[#16A34A]' : 'bg-[#DC2626]'
                                } text-white`}
                              >
                                {u.avatarUrl ? (
                                  <img src={u.avatarUrl} alt={u.fullName} className="w-full h-full object-cover" />
                                ) : (
                                  <User className="w-4 h-4" />
                                )}
                              </div>
                              <div
                                className={`w-2.5 h-2.5 rotate-45 -mt-1.5 border-r border-b border-white ${
                                  isMe ? 'bg-[#16A34A]' : 'bg-[#DC2626]'
                                }`}
                              />
                            </div>
                          </AdvancedMarker>
                          {infoOpenUid === u.uid && (
                            <InfoWindow
                              position={{ lat: u.lat, lng: u.lng }}
                              onCloseClick={() => setInfoOpenUid(null)}
                              pixelOffset={[0, -48]}
                            >
                              <div className="p-1 min-w-[170px] text-slate-900 space-y-1">
                                <div className="font-bold text-xs">{u.fullName}</div>
                                <div className="text-[10px] text-slate-600">
                                  {formatLastSeen(u.updatedAt, lang)} · {u.lat.toFixed(5)}, {u.lng.toFixed(5)}
                                </div>
                                <a
                                  href={`https://www.google.com/maps/dir/?api=1&destination=${u.lat},${u.lng}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] font-bold text-[#16A34A] hover:underline"
                                >
                                  <Navigation className="w-3 h-3" />
                                  {lang === 'hi' ? 'Google Maps में रास्ता खोलें' : 'Directions in Google Maps'}
                                </a>
                              </div>
                            </InfoWindow>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </GoogleMap>
                </APIProvider>
              ) : (
                <DualLiveMap
                  myUid={firebaseUser?.uid}
                  myCoords={myCoords}
                  myName={profile?.fullName || (lang === 'hi' ? 'आप' : 'You')}
                  myAvatarUrl={profile?.avatarUrl}
                  locations={visibleLocations}
                  selectedUser={activePeerTarget || activeFocusUser}
                  onSelectUser={handleSelectMember}
                  fitMode={fitMode}
                  fitTrigger={fitTrigger}
                  lang={lang}
                  formatLastSeen={formatLastSeen}
                  isLiveRecent={isLiveLocationRecent}
                />
              )}
            </div>
          </div>
        </div>

        {/* Clean Compact Footer */}
        <div className="px-4 py-2 bg-[#121519] border-t border-[#2C333B] flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-1.5 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold cursor-pointer transition-colors"
          >
            {lang === 'hi' ? 'बंद करें' : 'Close'}
          </button>
        </div>
      </div>
    </div>
  );
};
