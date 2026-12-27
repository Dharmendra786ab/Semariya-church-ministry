import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { UserLocation } from '../types/location';

interface DualLiveMapProps {
  myUid?: string;
  myCoords: { lat: number; lng: number; accuracy?: number } | null;
  myName: string;
  myAvatarUrl?: string;
  locations: UserLocation[];
  selectedUser: UserLocation | null;
  onSelectUser: (u: UserLocation) => void;
  fitMode: 'both' | 'me' | 'selected' | 'all';
  fitTrigger: number;
  lang: 'hi' | 'en';
  formatLastSeen: (iso: string | undefined, lang: 'hi' | 'en') => string;
  isLiveRecent: (iso: string | undefined) => boolean;
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildMarkerIcon(params: {
  label: string;
  avatarUrl?: string;
  isMe: boolean;
  isSelected: boolean;
  isLive: boolean;
}): L.DivIcon {
  const { label, avatarUrl, isMe, isSelected, isLive } = params;
  const safeLabel = escapeHtml(label);
  const bg = isMe ? '#16A34A' : isSelected ? '#B91C1C' : '#DC2626';
  const ring = isSelected ? '0 0 0 3px rgba(255,255,255,0.95), 0 4px 12px rgba(0,0,0,0.45)' : '0 2px 8px rgba(0,0,0,0.4)';
  const safeInitial = escapeHtml((label || 'U').trim().charAt(0).toUpperCase());
  const avatarInner = avatarUrl && /^https?:\/\//i.test(avatarUrl)
    ? `<img src="${escapeHtml(avatarUrl)}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:9999px;" referrerpolicy="no-referrer" />`
    : `<span style="font-size:13px;font-weight:800;color:#fff;line-height:1;">${safeInitial}</span>`;

  const pulseRing = isLive
    ? `<span style="position:absolute;inset:-6px;border-radius:9999px;border:2px solid ${
        isMe ? '#4ADE80' : '#F87171'
      };opacity:0.75;animation:ping 1.6s cubic-bezier(0,0,0.2,1) infinite;"></span>`
    : '';

  const html = `
    <div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);pointer-events:auto;">
      <div style="background:${bg};color:#fff;font-size:10px;font-weight:800;padding:2px 6px;border-radius:6px;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.35);margin-bottom:3px;border:1px solid rgba(255,255,255,0.85);">
        ${safeLabel}
      </div>
      <div style="position:relative;width:36px;height:36px;">
        ${pulseRing}
        <div style="position:relative;width:36px;height:36px;border-radius:9999px;background:${bg};border:2.5px solid #fff;box-shadow:${ring};display:flex;align-items:center;justify-content:center;overflow:hidden;">
          ${avatarInner}
        </div>
      </div>
      <div style="width:9px;height:9px;background:${bg};transform:rotate(45deg);margin-top:-5px;border-right:2px solid #fff;border-bottom:2px solid #fff;"></div>
    </div>
  `;

  return L.divIcon({
    html,
    className: 'custom-live-loc-marker',
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

export const DualLiveMap: React.FC<DualLiveMapProps> = ({
  myUid,
  myCoords,
  myName,
  myAvatarUrl,
  locations,
  selectedUser,
  onSelectUser,
  fitMode,
  fitTrigger,
  lang,
  formatLastSeen,
  isLiveRecent,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const streetLayerRef = useRef<L.TileLayer | null>(null);
  const satelliteLayerRef = useRef<L.TileLayer | null>(null);
  const markersRef = useRef<Map<string, L.Marker>>(new Map());
  const accuracyCircleRef = useRef<L.Circle | null>(null);
  const routeLineRef = useRef<L.Polyline | null>(null);
  const didInitialFitRef = useRef(false);
  const [mapStyle, setMapStyle] = useState<'street' | 'satellite'>('street');
  const onSelectRef = useRef(onSelectUser);
  onSelectRef.current = onSelectUser;

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const initialCenter: [number, number] = myCoords
      ? [myCoords.lat, myCoords.lng]
      : selectedUser
        ? [selectedUser.lat, selectedUser.lng]
        : locations[0]
          ? [locations[0].lat, locations[0].lng]
          : [23.8315, 81.3792];

    const map = L.map(containerRef.current, {
      center: initialCenter,
      zoom: 14,
      zoomControl: true,
      attributionControl: true,
    });

    const street = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap',
    });
    const satellite = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      {
        maxZoom: 19,
        attribution: '&copy; Esri',
      },
    );

    street.addTo(map);
    streetLayerRef.current = street;
    satelliteLayerRef.current = satellite;
    mapRef.current = map;

    // Ensure crisp sizing inside modal transitions
    window.setTimeout(() => map.invalidateSize(), 150);

    return () => {
      markersRef.current.clear();
      accuracyCircleRef.current = null;
      routeLineRef.current = null;
      streetLayerRef.current = null;
      satelliteLayerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Switch Street / Satellite layers cleanly
  useEffect(() => {
    const map = mapRef.current;
    const street = streetLayerRef.current;
    const satellite = satelliteLayerRef.current;
    if (!map || !street || !satellite) return;
    if (mapStyle === 'satellite') {
      if (map.hasLayer(street)) map.removeLayer(street);
      if (!map.hasLayer(satellite)) satellite.addTo(map);
    } else {
      if (map.hasLayer(satellite)) map.removeLayer(satellite);
      if (!map.hasLayer(street)) street.addTo(map);
    }
  }, [mapStyle]);

  // Sync live markers (BOTH User + ALL Mitra/Users simultaneously!) & connecting line
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const activeIds = new Set<string>();
    const myLocFromList = myUid ? locations.find((l) => l.uid === myUid) || null : null;
    const effectiveMe: UserLocation | null = myCoords
      ? {
          uid: myUid || '__me__',
          fullName: myName || (lang === 'hi' ? 'आप' : 'You'),
          avatarUrl: myAvatarUrl,
          role: 'member',
          lat: myCoords.lat,
          lng: myCoords.lng,
          accuracy: myCoords.accuracy,
          updatedAt: new Date().toISOString(),
        }
      : myLocFromList;

    // 1) Update/create User's own green marker
    if (effectiveMe) {
      const meKey = '__self__';
      activeIds.add(meKey);
      const meIcon = buildMarkerIcon({
        label: lang === 'hi' ? 'आप (यहाँ हैं)' : 'You (Here)',
        avatarUrl: effectiveMe.avatarUrl,
        isMe: true,
        isSelected: Boolean(selectedUser && selectedUser.uid === effectiveMe.uid),
        isLive: true,
      });

      const existing = markersRef.current.get(meKey);
      if (existing) {
        existing.setLatLng([effectiveMe.lat, effectiveMe.lng]);
        existing.setIcon(meIcon);
      } else {
        const m = L.marker([effectiveMe.lat, effectiveMe.lng], {
          icon: meIcon,
          zIndexOffset: 1000,
        })
          .bindTooltip(
            `<b>${escapeHtml(effectiveMe.fullName)}</b> (${lang === 'hi' ? 'आपकी लाइव लोकेशन' : 'Your Live Location'})`,
            { direction: 'top', offset: [0, -42] },
          )
          .on('click', () => {
            onSelectRef.current(effectiveMe);
          })
          .addTo(map);
        markersRef.current.set(meKey, m);
      }

      // Soft accuracy ring around User's live GPS pin
      const rad = Math.min(Math.max(effectiveMe.accuracy || 25, 15), 250);
      if (accuracyCircleRef.current) {
        accuracyCircleRef.current.setLatLng([effectiveMe.lat, effectiveMe.lng]);
        accuracyCircleRef.current.setRadius(rad);
      } else {
        accuracyCircleRef.current = L.circle([effectiveMe.lat, effectiveMe.lng], {
          radius: rad,
          color: '#16A34A',
          weight: 1.5,
          fillColor: '#22C55E',
          fillOpacity: 0.14,
        }).addTo(map);
      }
    } else if (accuracyCircleRef.current) {
      map.removeLayer(accuracyCircleRef.current);
      accuracyCircleRef.current = null;
    }

    // 2) Update/create ALL Mitra/Member red markers simultaneously
    locations.forEach((u) => {
      if (myUid && u.uid === myUid) return;
      const key = `peer:${u.uid}`;
      activeIds.add(key);
      const isSelected = Boolean(selectedUser && selectedUser.uid === u.uid);
      const isLive = isLiveRecent(u.updatedAt);
      const firstName = (u.fullName || 'Mitra').split(' ')[0];
      const icon = buildMarkerIcon({
        label: isLive ? `${firstName} ●` : firstName,
        avatarUrl: u.avatarUrl,
        isMe: false,
        isSelected,
        isLive,
      });

      const tooltipHtml = `<div style="font-size:11px;line-height:1.3;"><b>${escapeHtml(u.fullName)}</b><br/>${escapeHtml(
        formatLastSeen(u.updatedAt, lang),
      )}</div>`;

      const existing = markersRef.current.get(key);
      if (existing) {
        existing.setLatLng([u.lat, u.lng]);
        existing.setIcon(icon);
        existing.setZIndexOffset(isSelected ? 900 : 500);
        existing.setTooltipContent(tooltipHtml);
      } else {
        const m = L.marker([u.lat, u.lng], {
          icon,
          zIndexOffset: isSelected ? 900 : 500,
        })
          .bindTooltip(tooltipHtml, { direction: 'top', offset: [0, -42] })
          .on('click', () => {
            onSelectRef.current(u);
          })
          .addTo(map);
        markersRef.current.set(key, m);
      }
    });

    // Remove stale markers
    markersRef.current.forEach((marker, key) => {
      if (!activeIds.has(key)) {
        map.removeLayer(marker);
        markersRef.current.delete(key);
      }
    });

    // 3) Draw crisp live connecting line between User and selected Mitra (or closest visible Mitra)
    const targetPeer =
      selectedUser && (!myUid || selectedUser.uid !== myUid)
        ? selectedUser
        : locations.find((l) => !myUid || l.uid !== myUid) || null;

    if (effectiveMe && targetPeer) {
      const pts: [number, number][] = [
        [effectiveMe.lat, effectiveMe.lng],
        [targetPeer.lat, targetPeer.lng],
      ];
      if (routeLineRef.current) {
        routeLineRef.current.setLatLngs(pts);
      } else {
        routeLineRef.current = L.polyline(pts, {
          color: '#16A34A',
          weight: 3.5,
          opacity: 0.85,
          dashArray: '8, 8',
        }).addTo(map);
      }
    } else if (routeLineRef.current) {
      map.removeLayer(routeLineRef.current);
      routeLineRef.current = null;
    }

    // Auto-fit once on initial data load so BOTH pins show up immediately
    if (!didInitialFitRef.current && (effectiveMe || locations.length > 0)) {
      const boundsPts: [number, number][] = [];
      if (effectiveMe) boundsPts.push([effectiveMe.lat, effectiveMe.lng]);
      locations.forEach((l) => {
        if (!myUid || l.uid !== myUid) boundsPts.push([l.lat, l.lng]);
      });
      if (boundsPts.length >= 2) {
        map.fitBounds(L.latLngBounds(boundsPts), { padding: [52, 52], maxZoom: 16 });
        didInitialFitRef.current = true;
      } else if (boundsPts.length === 1) {
        map.setView(boundsPts[0], 15);
        didInitialFitRef.current = true;
      }
    }
  }, [myUid, myCoords, myName, myAvatarUrl, locations, selectedUser, lang, formatLastSeen, isLiveRecent]);

  // Explicit camera actions triggered by buttons / selecting a member
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const myLocFromList = myUid ? locations.find((l) => l.uid === myUid) || null : null;
    const meLatLng: [number, number] | null = myCoords
      ? [myCoords.lat, myCoords.lng]
      : myLocFromList
        ? [myLocFromList.lat, myLocFromList.lng]
        : null;

    if (fitMode === 'me' && meLatLng) {
      map.setView(meLatLng, 16, { animate: true });
      return;
    }

    if (fitMode === 'selected' && selectedUser) {
      if (meLatLng && (!myUid || selectedUser.uid !== myUid)) {
        // Show BOTH User & Selected Mitra together on screen!
        map.fitBounds(L.latLngBounds([meLatLng, [selectedUser.lat, selectedUser.lng]]), {
          padding: [56, 56],
          maxZoom: 16,
          animate: true,
        });
      } else {
        map.setView([selectedUser.lat, selectedUser.lng], 16, { animate: true });
      }
      return;
    }

    if (fitMode === 'both') {
      const targetPeer =
        selectedUser && (!myUid || selectedUser.uid !== myUid)
          ? selectedUser
          : locations.find((l) => !myUid || l.uid !== myUid) || null;
      if (meLatLng && targetPeer) {
        map.fitBounds(L.latLngBounds([meLatLng, [targetPeer.lat, targetPeer.lng]]), {
          padding: [56, 56],
          maxZoom: 16,
          animate: true,
        });
      } else if (meLatLng) {
        map.setView(meLatLng, 15, { animate: true });
      } else if (targetPeer) {
        map.setView([targetPeer.lat, targetPeer.lng], 15, { animate: true });
      }
      return;
    }

    if (fitMode === 'all') {
      const allPts: [number, number][] = [];
      if (meLatLng) allPts.push(meLatLng);
      locations.forEach((l) => {
        if (!myUid || l.uid !== myUid) allPts.push([l.lat, l.lng]);
      });
      if (allPts.length >= 2) {
        map.fitBounds(L.latLngBounds(allPts), { padding: [52, 52], maxZoom: 16, animate: true });
      } else if (allPts.length === 1) {
        map.setView(allPts[0], 15, { animate: true });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitTrigger, fitMode, selectedUser?.uid]);

  return (
    <div className="relative w-full h-full">
      <div ref={containerRef} className="w-full h-full z-0" />
      {/* Street / Satellite toggle */}
      <div className="absolute top-2.5 right-2.5 z-[400] flex items-center bg-[#121519]/90 border border-white/20 rounded-lg overflow-hidden shadow-lg">
        <button
          type="button"
          onClick={() => setMapStyle('street')}
          className={`px-2.5 py-1 text-[11px] font-bold cursor-pointer transition-colors ${
            mapStyle === 'street' ? 'bg-[#16A34A] text-white' : 'text-slate-300 hover:bg-white/10'
          }`}
        >
          {lang === 'hi' ? 'मैप' : 'Map'}
        </button>
        <button
          type="button"
          onClick={() => setMapStyle('satellite')}
          className={`px-2.5 py-1 text-[11px] font-bold cursor-pointer transition-colors ${
            mapStyle === 'satellite' ? 'bg-[#16A34A] text-white' : 'text-slate-300 hover:bg-white/10'
          }`}
        >
          {lang === 'hi' ? 'उपग्रह' : 'Satellite'}
        </button>
      </div>
      {/* Legend Pill showing green = You, red = Mitra */}
      <div className="absolute bottom-2.5 left-2.5 z-[400] flex items-center gap-2.5 px-2.5 py-1 rounded-lg bg-[#121519]/90 border border-white/15 text-[10px] font-semibold text-white shadow-lg">
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-[#16A34A] border border-white" />
          {lang === 'hi' ? 'आप' : 'You'}
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-[#DC2626] border border-white" />
          {lang === 'hi' ? 'मित्र' : 'Mitra'}
        </span>
      </div>
    </div>
  );
};
