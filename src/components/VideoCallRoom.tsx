import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Disc,
  FlipHorizontal2,
  Hand,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  MonitorUp,
  PhoneCall,
  PhoneOff,
  Radio,
  Search,
  Send,
  ShieldAlert,
  SwitchCamera,
  UserCheck,
  UserMinus,
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  applyAudioQualityProfile,
  configureAudioSender,
  configureReceiverLowLatency,
  configureVideoSender,
  createSoftNoiseGateState,
  createVoicePlaybackChain,
  HD_ICE_SERVERS,
  measureCallAudioQuality,
  optimizeOpusSdp,
  playPcmWithFade,
  processVoicePcmChunk,
  requestHdCallMedia,
  type CallAudioQualityTier,
  type VoicePlaybackChain,
} from '../lib/callAudio';
import { startCallRecording, type CallRecorderController } from '../lib/callRecorder';
import { playCallEndedTone, startOutgoingRingbackTone } from '../lib/soundAlerts';
import { realtimeClient } from '../lib/realtime';
import { CALL_RING_TIMEOUT_MS, useApp } from './AppContext';

interface PeerEntry {
  uid: string;
  name: string;
  stream?: MediaStream;
  relayFrame?: string;
  consented?: boolean;
  onStage?: boolean;
  handRaised?: boolean;
  isHost?: boolean;
}

interface RoomChatMessage {
  id: string;
  uid: string;
  name: string;
  text: string;
  createdAt: string;
}

const MAX_DIRECT_WEBRTC_PEERS = 8;
const TILES_PER_PAGE = 8;

function int16ToBase64(int16: Int16Array): string {
  const bytes = new Uint8Array(int16.buffer, int16.byteOffset, int16.byteLength);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToFloat32(b64: string): Float32Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const int16 = new Int16Array(bytes.buffer);
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    float32[i] = int16[i] / 32768;
  }
  return float32;
}

export const VideoCallRoom: React.FC = () => {
  const { activeCall, endCall, firebaseUser, profile, isPastorOrAdmin, lang, notify } = useApp();
  const [micOn, setMicOn] = useState(true);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [audioQualityTier, setAudioQualityTier] = useState<CallAudioQualityTier>('hd');
  const [camOn, setCamOn] = useState(Boolean(activeCall?.callType.includes('video')));
  const [screenOn, setScreenOn] = useState(false);
  const [handRaised, setHandRaised] = useState(false);
  const [recordingConsent, setRecordingConsent] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [recordingMode, setRecordingMode] = useState<'audio' | 'video'>('audio');
  const [incomingRecordingRequest, setIncomingRecordingRequest] = useState<{
    uid: string;
    name: string;
    mode: 'audio' | 'video';
  } | null>(null);
  const [peers, setPeers] = useState<PeerEntry[]>([]);
  const [mediaError, setMediaError] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);

  // 100-Participant Sabha Mode State
  const [maxParticipants, setMaxParticipants] = useState(100);
  const [sabhaBroadcast, setSabhaBroadcast] = useState(false);
  const [selfOnStage, setSelfOnStage] = useState(true);
  const [hostUid, setHostUid] = useState('');
  const [sidePanel, setSidePanel] = useState<'none' | 'participants' | 'chat'>('none');
  const [participantSearch, setParticipantSearch] = useState('');
  const [chatMessages, setChatMessages] = useState<RoomChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [page, setPage] = useState(0);
  const [fullscreenTargetUid, setFullscreenTargetUid] = useState<string | null>(null);
  const [fullscreenContain, setFullscreenContain] = useState(true);
  const fsSwipeRef = useRef<{ startX: number; startY: number; dy: number } | null>(null);
  const [fsDragY, setFsDragY] = useState(0);
  // Default TRUE for front camera & remote display so phone selfie reflection matches natural orientation
  const [flipSelfCam, setFlipSelfCam] = useState(true);
  const [flipRemoteCam, setFlipRemoteCam] = useState(true);
  const [cameraFacing, setCameraFacing] = useState<'user' | 'environment'>('user');
  const [switchingCamera, setSwitchingCamera] = useState(false);
  const flipSelfCamRef = useRef(true);
  flipSelfCamRef.current = flipSelfCam;

  // Per-call one-time screen share permission state
  const [screenShareGranted, setScreenShareGranted] = useState(false);
  const [screenShareRequestPending, setScreenShareRequestPending] = useState(false);
  const [screenShareGrantedUids, setScreenShareGrantedUids] = useState<Set<string>>(new Set());
  const [screenShareActiveUid, setScreenShareActiveUid] = useState('');
  const [incomingScreenRequest, setIncomingScreenRequest] = useState<{
    fromUid: string;
    fromName: string;
    isHostApproval: boolean;
  } | null>(null);

  const isDirectOutgoing = Boolean(
    activeCall?.isOutgoing &&
      !activeCall?.isMeeting &&
      (activeCall?.targetUid || (activeCall?.targetUids && activeCall.targetUids.length > 0)),
  );
  const ringTimeoutMs = activeCall?.ringTimeoutMs || CALL_RING_TIMEOUT_MS;
  const [callAnswered, setCallAnswered] = useState(!isDirectOutgoing);
  const [ringSecondsLeft, setRingSecondsLeft] = useState(Math.ceil(ringTimeoutMs / 1000));
  const callAnsweredRef = useRef(callAnswered);
  callAnsweredRef.current = callAnswered;
  const hadPeerRef = useRef(false);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const recorderRef = useRef<CallRecorderController | null>(null);
  const pendingAutoRecordRef = useRef(false);
  const peersRef = useRef<PeerEntry[]>(peers);
  peersRef.current = peers;
  const audioPlayCtxRef = useRef<AudioContext | null>(null);
  const voiceChainRef = useRef<VoicePlaybackChain | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const iceRestartTimersRef = useRef<Map<string, number>>(new Map());
  const statsCountersRef = useRef<Map<string, { packetsLost: number; packetsReceived: number }>>(new Map());
  const speakerMutedRef = useRef(speakerMuted);
  speakerMutedRef.current = speakerMuted;

  const micOnRef = useRef(micOn);
  micOnRef.current = micOn;
  const camOnRef = useRef(camOn);
  camOnRef.current = camOn;
  const screenOnRef = useRef(screenOn);
  screenOnRef.current = screenOn;
  const sabhaBroadcastRef = useRef(sabhaBroadcast);
  sabhaBroadcastRef.current = sabhaBroadcast;
  const selfOnStageRef = useRef(selfOnStage);
  selfOnStageRef.current = selfOnStage;

  // Reset ringing state whenever a new room session opens
  useEffect(() => {
    const outgoing = Boolean(
      activeCall?.isOutgoing &&
        !activeCall?.isMeeting &&
        (activeCall?.targetUid || (activeCall?.targetUids && activeCall.targetUids.length > 0)),
    );
    setCallAnswered(!outgoing);
    setRingSecondsLeft(Math.ceil((activeCall?.ringTimeoutMs || CALL_RING_TIMEOUT_MS) / 1000));
    hadPeerRef.current = false;
    setScreenShareGranted(false);
    setScreenShareRequestPending(false);
    setScreenShareGrantedUids(new Set());
    setScreenShareActiveUid('');
    setIncomingScreenRequest(null);
    setIncomingRecordingRequest(null);
    pendingAutoRecordRef.current = false;
  }, [activeCall?.roomId, activeCall?.isOutgoing, activeCall?.isMeeting, activeCall?.targetUid, activeCall?.targetUids, activeCall?.ringTimeoutMs]);

  // Play outgoing ringback tone for the caller and enforce 40-second auto-hangup returning to previous screen
  useEffect(() => {
    if (!activeCall || !isDirectOutgoing || callAnswered) return;
    const stopRingback = startOutgoingRingbackTone();
    const expiresAt = Date.now() + ringTimeoutMs;

    const tick = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
      setRingSecondsLeft(remaining);
    }, 500);

    const timeoutId = window.setTimeout(() => {
      if (callAnsweredRef.current) return;
      playCallEndedTone();
      notify(
        lang === 'hi'
          ? 'उत्तर नहीं मिला — कॉल समाप्त हो गई।'
          : 'No answer — call ended.',
        'info',
      );
      endCall('missed');
    }, ringTimeoutMs);

    return () => {
      stopRingback();
      window.clearInterval(tick);
      window.clearTimeout(timeoutId);
    };
  }, [activeCall, isDirectOutgoing, callAnswered, ringTimeoutMs, lang, notify, endCall]);

  // Listen for server call:accepted signal to immediately stop outgoing ringback
  useEffect(() => {
    if (!activeCall || !isDirectOutgoing || callAnswered) return;
    const roomId = activeCall.roomId;
    return realtimeClient.subscribe((msg) => {
      if (String(msg.type || '') === 'call:accepted' && String(msg.roomId || '') === roomId) {
        setCallAnswered(true);
      }
    });
  }, [activeCall, isDirectOutgoing, callAnswered]);

  // Firestore backup listener on the outgoing call doc so receiver decline cuts caller at ANY second
  useEffect(() => {
    if (!activeCall || !isDirectOutgoing || !activeCall.callDocId || activeCall.targetUids?.length) return;
    const callDocId = activeCall.callDocId;
    let handled = false;
    const unsub = onSnapshot(
      doc(db, 'calls', callDocId),
      (snap) => {
        if (handled || !snap.exists()) return;
        const status = String(snap.data()?.status || '');
        if (status === 'connected') {
          setCallAnswered(true);
        } else if ((status === 'missed' || status === 'ended') && !hadPeerRef.current) {
          handled = true;
          playCallEndedTone();
          endCall(status);
        }
      },
      () => {},
    );
    return unsub;
  }, [activeCall, isDirectOutgoing, endCall]);

  // Stop outgoing ringback as soon as any remote peer is present
  useEffect(() => {
    if (peers.length > 0) {
      hadPeerRef.current = true;
      if (!callAnswered) setCallAnswered(true);
    }
  }, [peers.length, callAnswered]);

  useEffect(() => {
    if (!activeCall || !firebaseUser) return;
    const roomId = activeCall.roomId;
    const myUid = firebaseUser.uid;
    let active = true;

    const sendJoin = () => {
      realtimeClient.send({
        type: 'room:join',
        roomId,
        isMeeting: Boolean(activeCall.isMeeting),
        isHost: isPastorOrAdmin,
      });
    };

    const opusOptions = {
      maxBitrate: activeCall.isMeeting ? 48000 : 64000,
      enableFec: true,
      enableDtx: true,
      ptime: 20,
      minptime: 10,
    };

    const createPeerConnection = (peerUid: string, peerName: string, isInitiator: boolean) => {
      let pc = pcsRef.current.get(peerUid);
      if (pc) return pc;

      pc = new RTCPeerConnection(HD_ICE_SERVERS);
      pcsRef.current.set(peerUid, pc);

      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((track) => {
          const sender = pc!.addTrack(track, localStreamRef.current!);
          if (track.kind === 'audio') {
            configureAudioSender(sender, activeCall.isMeeting ? 48_000 : 64_000);
          } else if (track.kind === 'video') {
            configureVideoSender(sender, activeCall.isMeeting ? 260_000 : 520_000);
          }
        });
      }

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          realtimeClient.send({
            type: 'rtc:ice',
            roomId,
            targetUid: peerUid,
            payload: e.candidate,
          });
        }
      };

      const triggerIceRestart = () => {
        if (!active || !pc || pc.signalingState !== 'stable') return;
        pc.createOffer({ iceRestart: true })
          .then((offer) => {
            const tunedSdp = optimizeOpusSdp(offer.sdp, opusOptions);
            const tunedOffer: RTCSessionDescriptionInit = { type: offer.type, sdp: tunedSdp || offer.sdp };
            return pc!.setLocalDescription(tunedOffer).then(() => tunedOffer);
          })
          .then((tunedOffer) => {
            realtimeClient.send({
              type: 'rtc:offer',
              roomId,
              targetUid: peerUid,
              payload: tunedOffer,
            });
          })
          .catch(() => {});
      };

      pc.oniceconnectionstatechange = () => {
        if (!pc) return;
        const existingTimer = iceRestartTimersRef.current.get(peerUid);
        if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
          if (existingTimer) {
            window.clearTimeout(existingTimer);
            iceRestartTimersRef.current.delete(peerUid);
          }
          // Re-apply high-priority audio tuning once connected
          pc.getSenders().forEach((s) => {
            if (s.track?.kind === 'audio') {
              configureAudioSender(s, activeCall.isMeeting ? 48_000 : 64_000);
            }
          });
        } else if (pc.iceConnectionState === 'failed') {
          if (existingTimer) {
            window.clearTimeout(existingTimer);
            iceRestartTimersRef.current.delete(peerUid);
          }
          if (isInitiator || myUid < peerUid) {
            triggerIceRestart();
          }
        } else if (pc.iceConnectionState === 'disconnected' && !existingTimer) {
          const timer = window.setTimeout(() => {
            iceRestartTimersRef.current.delete(peerUid);
            if (pc && (pc.iceConnectionState === 'disconnected' || pc.iceConnectionState === 'failed')) {
              if (isInitiator || myUid < peerUid) {
                triggerIceRestart();
              }
            }
          }, 3000);
          iceRestartTimersRef.current.set(peerUid, timer);
        }
      };

      pc.ontrack = (e) => {
        if (e.track.kind === 'audio') {
          configureReceiverLowLatency(e.receiver);
        }
        const remoteStream = e.streams[0];
        if (!remoteStream) return;
        setPeers((prev) =>
          prev.some((p) => p.uid === peerUid)
            ? prev.map((p) => (p.uid === peerUid ? { ...p, stream: remoteStream } : p))
            : [...prev, { uid: peerUid, name: peerName, stream: remoteStream }],
        );
      };

      if (isInitiator) {
        pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: true })
          .then((offer) => {
            const tunedSdp = optimizeOpusSdp(offer.sdp, opusOptions);
            const tunedOffer: RTCSessionDescriptionInit = { type: offer.type, sdp: tunedSdp || offer.sdp };
            return pc!.setLocalDescription(tunedOffer).then(() => tunedOffer);
          })
          .then((tunedOffer) => {
            realtimeClient.send({
              type: 'rtc:offer',
              roomId,
              targetUid: peerUid,
              payload: tunedOffer,
            });
          })
          .catch(() => {});
      }

      return pc;
    };

    const startMedia = async () => {
      try {
        const wantVideo = activeCall.callType.includes('video');
        const { stream, videoFallbackFailed } = await requestHdCallMedia(wantVideo);
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        localStreamRef.current = stream;
        if (videoFallbackFailed) {
          setCamOn(false);
          setMediaError(
            lang === 'hi'
              ? 'कैमरा उपलब्ध नहीं मिला — केवल स्पष्ट HD ऑडियो कॉल चालू है।'
              : 'Camera unavailable — continuing with crystal-clear HD audio call.',
          );
        }
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = stream;
        }
      } catch {
        setMediaError(
          lang === 'hi'
            ? 'कैमरा या माइक्रोफ़ोन की अनुमति नहीं मिली। केवल सुनने के मोड में जुड़े।'
            : 'Camera/microphone permission denied. Joined in receive-only mode.',
        );
      }
      sendJoin();
    };

    startMedia();

    const unsubOpen = realtimeClient.subscribeOpen(() => {
      if (active) sendJoin();
    });

    const unsub = realtimeClient.subscribe(async (msg) => {
      if (String(msg.roomId || '') !== roomId) return;
      const type = String(msg.type || '');

      if (type === 'room:full') {
        notify(
          lang === 'hi'
            ? `मीटिंग में ${Number(msg.maxParticipants) || 100} प्रतिभागियों की अधिकतम सीमा पूरी हो चुकी है।`
            : `Meeting has reached its ${Number(msg.maxParticipants) || 100}-participant capacity.`,
          'error',
        );
        endCall();
        return;
      }

      if (type === 'room:peers' && Array.isArray(msg.peers)) {
        const list = msg.peers as {
          uid: string;
          name: string;
          onStage?: boolean;
          handRaised?: boolean;
          isHost?: boolean;
        }[];
        const broadcastOn = Boolean(msg.sabhaBroadcast);
        setMaxParticipants(Number(msg.maxParticipants) || 100);
        setSabhaBroadcast(broadcastOn);
        setHostUid(String(msg.hostUid || ''));
        if (typeof msg.selfOnStage === 'boolean') {
          setSelfOnStage(msg.selfOnStage);
          if (!msg.selfOnStage && !isPastorOrAdmin) {
            localStreamRef.current?.getAudioTracks().forEach((t) => {
              t.enabled = false;
            });
            setMicOn(false);
          }
        }
        if (Array.isArray(msg.chatHistory)) {
          setChatMessages(msg.chatHistory as RoomChatMessage[]);
        }
        if (Array.isArray(msg.screenShareGrantedUids)) {
          const grantedList = msg.screenShareGrantedUids.map((u) => String(u));
          setScreenShareGrantedUids(new Set(grantedList));
          setScreenShareGranted(grantedList.includes(myUid));
        }
        if (typeof msg.screenShareActiveUid === 'string') {
          setScreenShareActiveUid(msg.screenShareActiveUid);
        }

        setPeers(
          list.map((p) => ({
            uid: p.uid,
            name: p.name,
            onStage: Boolean(p.onStage),
            handRaised: Boolean(p.handRaised),
            isHost: Boolean(p.isHost),
          })),
        );

        // Connect WebRTC directly only to Stage peers (or up to MAX_DIRECT_WEBRTC_PEERS) so 100 listeners never overload CPU/bandwidth
        const canSelfConnectDirect = msg.selfOnStage !== false || list.length < MAX_DIRECT_WEBRTC_PEERS;
        if (canSelfConnectDirect) {
          const directTargets = list.filter((p) => p.uid !== myUid && (p.onStage || list.length <= MAX_DIRECT_WEBRTC_PEERS));
          directTargets.slice(0, MAX_DIRECT_WEBRTC_PEERS).forEach((p) => {
            createPeerConnection(p.uid, p.name, true);
          });
        }
        return;
      }

      if (type === 'room:peer-joined') {
        const uid = String(msg.uid || '');
        const name = String(msg.name || 'Member');
        if (!uid || uid === myUid) return;
        if (typeof msg.sabhaBroadcast === 'boolean') {
          setSabhaBroadcast(msg.sabhaBroadcast);
        }
        setPeers((prev) =>
          prev.some((p) => p.uid === uid)
            ? prev.map((p) =>
                p.uid === uid
                  ? {
                      ...p,
                      name,
                      onStage: typeof msg.onStage === 'boolean' ? msg.onStage : p.onStage,
                      handRaised: Boolean(msg.handRaised),
                      isHost: Boolean(msg.isHost),
                    }
                  : p,
              )
            : [
                ...prev,
                {
                  uid,
                  name,
                  onStage: typeof msg.onStage === 'boolean' ? msg.onStage : true,
                  handRaised: Boolean(msg.handRaised),
                  isHost: Boolean(msg.isHost),
                },
              ],
        );
        return;
      }

      if (type === 'room:peer-left') {
        const uid = String(msg.uid || '');
        const pc = pcsRef.current.get(uid);
        if (pc) {
          pc.close();
          pcsRef.current.delete(uid);
        }
        setScreenShareActiveUid((prev) => (prev === uid ? '' : prev));
        setScreenShareGrantedUids((prev) => {
          if (!prev.has(uid)) return prev;
          const next = new Set(prev);
          next.delete(uid);
          return next;
        });
        setIncomingScreenRequest((prev) => (prev?.fromUid === uid ? null : prev));
        setPeers((prev) => {
          const next = prev.filter((p) => p.uid !== uid);
          if (next.length === 0) setScreenShareRequestPending(false);
          const isSingleCall = !activeCall.isMeeting && !activeCall.targetUids?.length;
          if (isSingleCall && hadPeerRef.current && next.length === 0) {
            playCallEndedTone();
            notify(lang === 'hi' ? 'कॉल समाप्त हो गई।' : 'Call ended.', 'info');
            window.setTimeout(() => endCall(), 0);
          }
          return next;
        });
        return;
      }

      if (type === 'rtc:offer') {
        const fromUid = String(msg.fromUid || '');
        const fromName = String(msg.fromName || 'Member');
        if (!fromUid || pcsRef.current.size >= MAX_DIRECT_WEBRTC_PEERS + 2) return;
        const pc = createPeerConnection(fromUid, fromName, false);
        const rawOffer = msg.payload as RTCSessionDescriptionInit;
        const tunedRemoteOffer: RTCSessionDescriptionInit = {
          type: rawOffer.type,
          sdp: optimizeOpusSdp(rawOffer.sdp, opusOptions) || rawOffer.sdp,
        };
        await pc.setRemoteDescription(new RTCSessionDescription(tunedRemoteOffer));
        const answer = await pc.createAnswer();
        const tunedAnswer: RTCSessionDescriptionInit = {
          type: answer.type,
          sdp: optimizeOpusSdp(answer.sdp, opusOptions) || answer.sdp,
        };
        await pc.setLocalDescription(tunedAnswer);
        realtimeClient.send({
          type: 'rtc:answer',
          roomId,
          targetUid: fromUid,
          payload: tunedAnswer,
        });
        return;
      }

      if (type === 'rtc:answer') {
        const fromUid = String(msg.fromUid || '');
        const pc = pcsRef.current.get(fromUid);
        if (pc) {
          const rawAnswer = msg.payload as RTCSessionDescriptionInit;
          const tunedRemoteAnswer: RTCSessionDescriptionInit = {
            type: rawAnswer.type,
            sdp: optimizeOpusSdp(rawAnswer.sdp, opusOptions) || rawAnswer.sdp,
          };
          await pc.setRemoteDescription(new RTCSessionDescription(tunedRemoteAnswer));
        }
        return;
      }

      if (type === 'rtc:ice') {
        const fromUid = String(msg.fromUid || '');
        const pc = pcsRef.current.get(fromUid);
        if (pc && msg.payload) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(msg.payload as RTCIceCandidateInit));
          } catch {
            // Ignore late ICE candidates
          }
        }
        return;
      }

      if (type === 'room:recording-request') {
        const uid = String(msg.uid || '');
        const name = String(msg.name || 'Member');
        if (!uid || uid === myUid) return;
        setIncomingRecordingRequest({
          uid,
          name,
          mode: msg.mode === 'video' ? 'video' : 'audio',
        });
        return;
      }

      if (type === 'room:recording-consent') {
        const uid = String(msg.uid || '');
        const consented = Boolean(msg.consented);
        setPeers((prev) => prev.map((p) => (p.uid === uid ? { ...p, consented } : p)));
        return;
      }

      if (type === 'room:screen-request') {
        const fromUid = String(msg.fromUid || '');
        const fromName = String(msg.fromName || 'Member');
        if (!fromUid || fromUid === myUid) return;
        setIncomingScreenRequest({
          fromUid,
          fromName,
          isHostApproval: Boolean(msg.isHostApproval),
        });
        return;
      }

      if (type === 'room:screen-permission') {
        const targetUid = String(msg.targetUid || '');
        const granted = Boolean(msg.granted);
        const byName = String(msg.byName || (lang === 'hi' ? 'होस्ट' : 'Host'));
        setScreenShareGrantedUids((prev) => {
          const next = new Set(prev);
          if (granted) next.add(targetUid);
          else next.delete(targetUid);
          return next;
        });

        if (targetUid === myUid) {
          setScreenShareGranted(granted);
          setScreenShareRequestPending(false);
          if (granted) {
            notify(
              lang === 'hi'
                ? `${byName} ने आपको इस कॉल में 1 बार स्क्रीन शेयर की अनुमति दी है।`
                : `${byName} granted you 1-time screen share permission for this call.`,
              'success',
            );
          } else if (msg.denied) {
            notify(
              msg.reason === 'no_peer'
                ? lang === 'hi'
                  ? 'अभी कोई दूसरा यूज़र कॉल में नहीं जुड़ा है — उनके जुड़ने पर अनुरोध भेजें।'
                  : 'Wait for the other user to join before requesting screen share.'
                : msg.reason === 'permission_required'
                  ? lang === 'hi'
                    ? 'स्क्रीन शेयर के लिए पहले अनुमति लेना ज़रूरी है।'
                    : 'Permission is required before sharing your screen.'
                  : lang === 'hi'
                    ? `${byName} ने स्क्रीन शेयर की अनुमति अस्वीकार की।`
                    : `${byName} declined your screen share request.`,
              'info',
            );
          } else if (msg.consumed) {
            notify(
              lang === 'hi'
                ? 'आपकी एक-बार की स्क्रीन शेयर अनुमति समाप्त हो गई है।'
                : 'Your one-time screen share permission has ended.',
              'info',
            );
          } else if (!isPastorOrAdmin) {
            notify(
              lang === 'hi'
                ? 'एडमिन ने स्क्रीन शेयर अनुमति वापस ले ली है।'
                : 'Screen share permission was revoked.',
              'info',
            );
          }
        }
        return;
      }

      if (type === 'room:screen-share') {
        const uid = String(msg.uid || '');
        const activeFlag = Boolean(msg.active);
        const who = String(msg.name || 'Member');
        if (activeFlag) {
          setScreenShareActiveUid(uid);
          if (uid !== myUid) {
            notify(
              lang === 'hi' ? `${who} स्क्रीन शेयर कर रहे हैं।` : `${who} started screen sharing.`,
              'info',
            );
          }
        } else {
          setScreenShareActiveUid((cur) => (cur === uid ? '' : cur));
          if (uid === myUid && msg.stoppedByHost && screenOnRef.current) {
            screenStreamRef.current?.getTracks().forEach((t) => t.stop());
            screenStreamRef.current = null;
            setScreenOn(false);
            if (localVideoRef.current && localStreamRef.current) {
              localVideoRef.current.srcObject = localStreamRef.current;
            }
            const origVideoTrack = localStreamRef.current?.getVideoTracks()[0] || null;
            pcsRef.current.forEach((pc) => {
              const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
              if (sender) sender.replaceTrack(origVideoTrack).catch(() => {});
            });
            notify(
              lang === 'hi' ? 'एडमिन ने आपका स्क्रीन शेयर बंद किया।' : 'Host stopped your screen share.',
              'info',
            );
          }
        }
        return;
      }

      if (type === 'room:hand-raise') {
        const uid = String(msg.uid || '');
        const activeFlag = Boolean(msg.active);
        if (uid === myUid) {
          setHandRaised(activeFlag);
        } else {
          setPeers((prev) => prev.map((p) => (p.uid === uid ? { ...p, handRaised: activeFlag } : p)));
        }
        return;
      }

      if (type === 'room:stage-updated') {
        const targetUid = String(msg.targetUid || '');
        const onStage = Boolean(msg.onStage);
        if (targetUid === myUid) {
          setSelfOnStage(onStage);
          if (onStage) {
            setHandRaised(false);
            notify(
              lang === 'hi' ? 'होस्ट ने आपको मंच पर बोलने की अनुमति दी है।' : 'Host invited you to speak on Stage.',
              'success',
            );
          } else if (!isPastorOrAdmin) {
            localStreamRef.current?.getAudioTracks().forEach((t) => {
              t.enabled = false;
            });
            setMicOn(false);
            notify(
              lang === 'hi' ? 'आपको श्रोता मोड में रखा गया है।' : 'Moved to audience listen mode.',
              'info',
            );
          }
        } else {
          setPeers((prev) =>
            prev.map((p) => (p.uid === targetUid ? { ...p, onStage, handRaised: onStage ? false : p.handRaised } : p)),
          );
        }
        return;
      }

      if (type === 'room:stage-limit') {
        notify(
          lang === 'hi'
            ? `एक समय में अधिकतम ${Number(msg.maxStage) || 8} वक्ता ही स्टेज पर रह सकते हैं।`
            : `Maximum ${Number(msg.maxStage) || 8} active speakers allowed on stage at once.`,
          'info',
        );
        return;
      }

      if (type === 'room:sabha-mode') {
        const enabled = Boolean(msg.enabled);
        setSabhaBroadcast(enabled);
        notify(
          enabled
            ? lang === 'hi'
              ? 'सभा 100-व्यक्ति प्रसारण मोड चालू किया गया।'
              : 'Sabha 100-Participant Broadcast Mode enabled.'
            : lang === 'hi'
              ? 'सामान्य कॉल मोड सक्रिय है।'
              : 'Standard call mode active.',
          'info',
        );
        return;
      }

      if (type === 'room:mute-all') {
        if (!isPastorOrAdmin) {
          localStreamRef.current?.getAudioTracks().forEach((t) => {
            t.enabled = false;
          });
          setMicOn(false);
          notify(
            lang === 'hi'
              ? `${String(msg.byName || 'Host')} ने सभी माइक म्यूट किए हैं।`
              : `${String(msg.byName || 'Host')} muted all microphones.`,
            'info',
          );
        }
        return;
      }

      if (type === 'room:chat' && msg.entry) {
        const entry = msg.entry as RoomChatMessage;
        setChatMessages((prev) => (prev.some((m) => m.id === entry.id) ? prev : [...prev.slice(-99), entry]));
        return;
      }

      // Server-relayed live audio for 100-listener Sabha Broadcast (only when no direct WebRTC stream for sender)
      if (type === 'room:media-audio') {
        const senderUid = String(msg.uid || '');
        if (!senderUid || senderUid === myUid || pcsRef.current.has(senderUid)) return;
        const pcm = String(msg.pcm || '');
        const sampleRate = Number(msg.sampleRate) || 16000;
        if (!pcm) return;
        try {
          if (!audioPlayCtxRef.current) {
            const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
            if (!Ctx) return;
            audioPlayCtxRef.current = new Ctx();
            voiceChainRef.current = createVoicePlaybackChain(audioPlayCtxRef.current);
            voiceChainRef.current.gain.gain.value = speakerMutedRef.current ? 0 : 1.15;
            nextPlayTimeRef.current = audioPlayCtxRef.current.currentTime;
          }
          const ctx = audioPlayCtxRef.current;
          if (ctx.state === 'suspended') {
            ctx.resume().catch(() => {});
          }
          const samples = base64ToFloat32(pcm);
          recorderRef.current?.pushRelayPcm(samples, sampleRate);
          if (voiceChainRef.current) {
            voiceChainRef.current.gain.gain.value = speakerMutedRef.current ? 0 : 1.15;
            playPcmWithFade(ctx, voiceChainRef.current.input, samples, sampleRate, nextPlayTimeRef);
          } else {
            playPcmWithFade(ctx, ctx.destination, samples, sampleRate, nextPlayTimeRef);
          }
        } catch {
          // ignore audio decode glitches on background tabs
        }
        return;
      }

      // Server-relayed live camera/screen JPEG frame for 100-listener Sabha Broadcast
      if (type === 'room:media-frame') {
        const senderUid = String(msg.uid || '');
        const frame = String(msg.frame || '');
        if (!senderUid || senderUid === myUid || !frame) return;
        setPeers((prev) =>
          prev.map((p) => (p.uid === senderUid ? { ...p, relayFrame: frame, onStage: true } : p)),
        );
      }
    });

    // Live adaptive bitrate monitor: prioritizes crystal-clear voice over video when network dips
    const qualityTimer = window.setInterval(async () => {
      if (!active || pcsRef.current.size === 0) return;
      let worstTier: CallAudioQualityTier = 'hd';
      for (const [peerUid, pc] of pcsRef.current.entries()) {
        if (pc.iceConnectionState !== 'connected' && pc.iceConnectionState !== 'completed') continue;
        const prevCounters = statsCountersRef.current.get(peerUid);
        const { metrics, counters } = await measureCallAudioQuality(pc, prevCounters);
        statsCountersRef.current.set(peerUid, counters);
        applyAudioQualityProfile(pc, metrics.tier, Boolean(activeCall.isMeeting));
        if (metrics.tier === 'saver') worstTier = 'saver';
        else if (metrics.tier === 'balanced' && worstTier === 'hd') worstTier = 'balanced';
      }
      setAudioQualityTier(worstTier);
    }, 2500);

    return () => {
      active = false;
      window.clearInterval(qualityTimer);
      iceRestartTimersRef.current.forEach((t) => window.clearTimeout(t));
      iceRestartTimersRef.current.clear();
      statsCountersRef.current.clear();
      unsub();
      unsubOpen();
      realtimeClient.send({ type: 'room:leave', roomId });
      pcsRef.current.forEach((pc) => pc.close());
      pcsRef.current.clear();
      recorderRef.current?.stop();
      recorderRef.current = null;
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      if (voiceChainRef.current) {
        voiceChainRef.current.dispose();
        voiceChainRef.current = null;
      }
      if (audioPlayCtxRef.current) {
        audioPlayCtxRef.current.close().catch(() => {});
        audioPlayCtxRef.current = null;
      }
    };
  }, [activeCall, firebaseUser, isPastorOrAdmin, lang, notify, endCall]);

  // Sabha Broadcast Upstream Capture Loop: Stage Speaker / Host sends 1 stream to server -> server fans out to up to 100 participants
  useEffect(() => {
    if (!activeCall || !firebaseUser) return;
    if (!sabhaBroadcast && peers.length < MAX_DIRECT_WEBRTC_PEERS) return;
    if (!selfOnStage && !isPastorOrAdmin && !screenOn) return;

    const roomId = activeCall.roomId;
    let audioCtx: AudioContext | null = null;
    let processor: ScriptProcessorNode | null = null;
    let sourceNode: MediaStreamAudioSourceNode | null = null;
    let frameTimer: number | null = null;

    const setupCapture = () => {
      const stream = screenStreamRef.current || localStreamRef.current;
      if (stream && stream.getAudioTracks().length > 0 && !audioCtx) {
        try {
          const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          if (Ctx) {
            audioCtx = new Ctx({ sampleRate: 24000 });
            const audioOnly = new MediaStream(stream.getAudioTracks());
            sourceNode = audioCtx.createMediaStreamSource(audioOnly);
            processor = audioCtx.createScriptProcessor(2048, 1, 1);
            const gateState = createSoftNoiseGateState();
            // Silent gain sink so ScriptProcessor runs without local mic feedback echo
            const silentSink = audioCtx.createGain();
            silentSink.gain.value = 0;
            processor.onaudioprocess = (ev) => {
              if (!micOnRef.current || (!sabhaBroadcastRef.current && peers.length < MAX_DIRECT_WEBRTC_PEERS)) return;
              const input = ev.inputBuffer.getChannelData(0);
              const sr = audioCtx?.sampleRate || 24000;
              const { int16, shouldSend } = processVoicePcmChunk(input, sr, gateState);
              if (!shouldSend) return;
              realtimeClient.send({
                type: 'room:media-audio',
                roomId,
                sampleRate: sr,
                pcm: int16ToBase64(int16),
              });
            };
            sourceNode.connect(processor);
            processor.connect(silentSink);
            silentSink.connect(audioCtx.destination);
          }
        } catch {
          // ignore audio capture fallback errors
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 270;
      const ctx2d = canvas.getContext('2d');

      frameTimer = window.setInterval(() => {
        if (!ctx2d || !localVideoRef.current) return;
        if (!camOnRef.current && !screenOnRef.current) return;
        if (!sabhaBroadcastRef.current && peers.length < MAX_DIRECT_WEBRTC_PEERS) return;
        const vid = localVideoRef.current;
        if (vid.readyState < 2 || vid.videoWidth === 0) return;
        ctx2d.drawImage(vid, 0, 0, canvas.width, canvas.height);
        const frame = canvas.toDataURL('image/jpeg', 0.52);
        realtimeClient.send({ type: 'room:media-frame', roomId, frame });
      }, 280);
    };

    const startTimeout = window.setTimeout(setupCapture, 400);

    return () => {
      window.clearTimeout(startTimeout);
      if (frameTimer) window.clearInterval(frameTimer);
      try {
        processor?.disconnect();
        sourceNode?.disconnect();
        audioCtx?.close().catch(() => {});
      } catch {
        // ignore cleanup errors
      }
    };
  }, [activeCall, firebaseUser, sabhaBroadcast, selfOnStage, isPastorOrAdmin, screenOn, peers.length]);

  const sortedPeers = useMemo(() => {
    return [...peers].sort((a, b) => {
      if (Boolean(a.isHost) !== Boolean(b.isHost)) return a.isHost ? -1 : 1;
      if (Boolean(a.onStage) !== Boolean(b.onStage)) return a.onStage ? -1 : 1;
      if (Boolean(a.handRaised) !== Boolean(b.handRaised)) return a.handRaised ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }, [peers]);

  const totalPages = Math.max(1, Math.ceil(sortedPeers.length / TILES_PER_PAGE));
  const safePage = Math.min(page, totalPages - 1);
  const visiblePeers = useMemo(
    () => sortedPeers.slice(safePage * TILES_PER_PAGE, (safePage + 1) * TILES_PER_PAGE),
    [sortedPeers, safePage],
  );

  const filteredParticipants = useMemo(() => {
    const q = participantSearch.trim().toLowerCase();
    if (!q) return sortedPeers;
    return sortedPeers.filter((p) => p.name.toLowerCase().includes(q));
  }, [sortedPeers, participantSearch]);

  const fullscreenPeer = useMemo(() => {
    if (!fullscreenTargetUid || fullscreenTargetUid === '__self__') return null;
    return peers.find((p) => p.uid === fullscreenTargetUid) || null;
  }, [fullscreenTargetUid, peers]);

  // If the pinned participant leaves the call, gracefully return to grid view
  useEffect(() => {
    if (fullscreenTargetUid && fullscreenTargetUid !== '__self__' && !peers.some((p) => p.uid === fullscreenTargetUid)) {
      setFullscreenTargetUid(null);
    }
  }, [fullscreenTargetUid, peers]);

  // Re-attach local <video> stream whenever layout switches between Grid and Fullscreen
  useEffect(() => {
    const stream = screenOn ? screenStreamRef.current : localStreamRef.current;
    if (localVideoRef.current && stream) {
      localVideoRef.current.srcObject = stream;
      localVideoRef.current.play().catch(() => {});
    }
  }, [fullscreenTargetUid, camOn, screenOn]);

  const openFullscreenParticipant = (targetUid: string) => {
    setFullscreenTargetUid(targetUid);
    if (typeof window !== 'undefined' && window.innerWidth < 640) {
      setSidePanel('none');
    }
  };

  if (!activeCall) return null;

  const toggleMic = () => {
    if (!selfOnStage && !isPastorOrAdmin && sabhaBroadcast) {
      notify(
        lang === 'hi'
          ? 'सभा मोड में बोलने के लिए पहले "हाथ उठाएं" दबाकर होस्ट की अनुमति लें।'
          : 'In Sabha mode, raise your hand so the Host can invite you to speak.',
        'info',
      );
      return;
    }
    const next = !micOn;
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = next;
    });
    setMicOn(next);
  };

  const toggleCam = () => {
    const next = !camOn;
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = next;
    });
    setCamOn(next);
  };

  const switchCameraFacing = async () => {
    if (switchingCamera || !navigator.mediaDevices?.getUserMedia) return;
    setSwitchingCamera(true);
    const nextFacing: 'user' | 'environment' = cameraFacing === 'user' ? 'environment' : 'user';
    const currentVideoTrack = localStreamRef.current?.getVideoTracks()[0];
    const currentDeviceId = currentVideoTrack?.getSettings?.().deviceId;

    let newStream: MediaStream | null = null;
    try {
      // Stop existing video track first so single-camera mobile hardware frees it cleanly
      if (currentVideoTrack) {
        try {
          currentVideoTrack.stop();
        } catch {
          // ignore
        }
      }

      // Attempt 1: HD facingMode ideal constraint
      try {
        newStream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: nextFacing },
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30, max: 30 },
          },
          audio: false,
        });
      } catch {
        // Attempt 2: Exact / simple facingMode constraint
        try {
          newStream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: nextFacing },
            audio: false,
          });
        } catch {
          // Attempt 3: Enumerate videoinput devices and pick another lens
          const devices = await navigator.mediaDevices.enumerateDevices();
          const videoInputs = devices.filter((d) => d.kind === 'videoinput');
          const other = videoInputs.find((d) => d.deviceId && d.deviceId !== currentDeviceId) || videoInputs[0];
          if (other?.deviceId) {
            newStream = await navigator.mediaDevices.getUserMedia({
              video: { deviceId: { exact: other.deviceId } },
              audio: false,
            });
          } else {
            throw new Error('no-camera');
          }
        }
      }

      const newTrack = newStream.getVideoTracks()[0];
      if (!newTrack) throw new Error('no-video-track');
      newTrack.enabled = true;

      // Build/update local MediaStream keeping the crystal-clear HD audio track untouched
      if (localStreamRef.current) {
        localStreamRef.current.getVideoTracks().forEach((oldTrack) => {
          localStreamRef.current?.removeTrack(oldTrack);
          try {
            oldTrack.stop();
          } catch {
            // ignore
          }
        });
        localStreamRef.current.addTrack(newTrack);
      } else {
        localStreamRef.current = newStream;
      }

      // Detect actual lens used if browser reports facingMode
      const reportedFacing = newTrack.getSettings?.().facingMode;
      const resolvedFacing: 'user' | 'environment' =
        reportedFacing === 'environment' ? 'environment' : reportedFacing === 'user' ? 'user' : nextFacing;
      setCameraFacing(resolvedFacing);
      setCamOn(true);

      // Update local preview if not screen sharing
      if (!screenOn && localVideoRef.current && localStreamRef.current) {
        localVideoRef.current.srcObject = localStreamRef.current;
        localVideoRef.current.play().catch(() => {});
      }

      // Hot-swap video track on all active WebRTC peer connections with zero audio interruption
      pcsRef.current.forEach((pc) => {
        const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) {
          sender.replaceTrack(newTrack).catch(() => {});
        } else if (localStreamRef.current) {
          try {
            pc.addTrack(newTrack, localStreamRef.current);
          } catch {
            // ignore if negotiation required
          }
        }
      });

      notify(
        resolvedFacing === 'environment'
          ? lang === 'hi' ? 'बैक कैमरा चालू हो गया।' : 'Back camera enabled.'
          : lang === 'hi' ? 'फ्रंट कैमरा चालू हो गया।' : 'Front camera enabled.',
        'info',
      );
    } catch {
      notify(
        lang === 'hi'
          ? 'इस डिवाइस पर कैमरा स्विच नहीं हो सका।'
          : 'Could not switch camera on this device.',
        'error',
      );
    } finally {
      setSwitchingCamera(false);
    }
  };

  const stopLocalScreenShare = (notifyServer = true) => {
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current = null;
    setScreenOn(false);
    if (localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
    }
    const origVideoTrack = localStreamRef.current?.getVideoTracks()[0] || null;
    pcsRef.current.forEach((pc) => {
      const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) sender.replaceTrack(origVideoTrack).catch(() => {});
    });
    if (notifyServer && activeCall) {
      realtimeClient.send({
        type: 'room:screen-share',
        roomId: activeCall.roomId,
        active: false,
      });
    }
  };

  const hasHostInCall = Boolean(hostUid) || isPastorOrAdmin || peers.some((p) => p.isHost);
  const canManagePeerScreen = isPastorOrAdmin || hostUid === firebaseUser?.uid || !hasHostInCall;
  const canShareScreenDirectly = isPastorOrAdmin || hostUid === firebaseUser?.uid || screenShareGranted;

  const toggleScreenShare = async () => {
    if (!activeCall) return;
    if (screenOn) {
      stopLocalScreenShare(true);
      return;
    }

    if (!canShareScreenDirectly) {
      if (peers.length === 0) {
        notify(
          lang === 'hi'
            ? 'पहले दूसरे यूज़र को कॉल में जुड़ने दें, फिर स्क्रीन शेयर की अनुमति मांगें।'
            : 'Wait for the other user to join before requesting screen share.',
          'info',
        );
        return;
      }
      if (screenShareRequestPending) {
        notify(
          lang === 'hi'
            ? 'आपका अनुरोध पहले ही भेजा जा चुका है — अनुमति की प्रतीक्षा करें।'
            : 'Request already sent — waiting for approval.',
          'info',
        );
        return;
      }
      setScreenShareRequestPending(true);
      realtimeClient.send({
        type: 'room:screen-request',
        roomId: activeCall.roomId,
      });
      notify(
        lang === 'hi'
          ? 'दूसरे यूज़र से स्क्रीन शेयर की अनुमति मांगी गई है (सिर्फ इस कॉल में 1 बार)।'
          : 'Requested 1-time screen share permission from the other user.',
        'info',
      );
      return;
    }

    if (!navigator.mediaDevices?.getDisplayMedia) {
      notify(
        lang === 'hi'
          ? 'इस डिवाइस/ब्राउज़र पर स्क्रीन शेयर समर्थित नहीं है।'
          : 'Screen sharing is not supported on this browser.',
        'error',
      );
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      screenStreamRef.current = displayStream;
      const track = displayStream.getVideoTracks()[0];
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = displayStream;
      }

      pcsRef.current.forEach((pc, peerUid) => {
        const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) {
          sender.replaceTrack(track).catch(() => {});
        } else {
          // Handle audio-only calls / denied camera gracefully by adding screen track & renegotiating
          try {
            pc.addTrack(track, displayStream);
            const screenOpusOpts = {
              maxBitrate: activeCall.isMeeting ? 48000 : 64000,
              enableFec: true,
              enableDtx: true,
              ptime: 20,
              minptime: 10,
            };
            pc.createOffer()
              .then((offer) => {
                const tuned: RTCSessionDescriptionInit = {
                  type: offer.type,
                  sdp: optimizeOpusSdp(offer.sdp, screenOpusOpts) || offer.sdp,
                };
                return pc.setLocalDescription(tuned).then(() => tuned);
              })
              .then((tuned) => {
                realtimeClient.send({
                  type: 'rtc:offer',
                  roomId: activeCall.roomId,
                  targetUid: peerUid,
                  payload: tuned,
                });
              })
              .catch(() => {});
          } catch {
            // ignore renegotiation error
          }
        }
      });

      track.onended = () => {
        stopLocalScreenShare(true);
      };
      setScreenOn(true);
      setScreenShareActiveUid(firebaseUser?.uid || '');
      realtimeClient.send({
        type: 'room:screen-share',
        roomId: activeCall.roomId,
        active: true,
      });
    } catch {
      notify(lang === 'hi' ? 'स्क्रीन शेयर रद्द किया गया।' : 'Screen sharing cancelled.', 'info');
    }
  };

  const togglePeerScreenGrant = (peer: PeerEntry) => {
    if (!activeCall || !canManagePeerScreen || peer.uid === firebaseUser?.uid) return;
    const currentlyGranted = screenShareGrantedUids.has(peer.uid);
    realtimeClient.send({
      type: 'room:screen-grant',
      roomId: activeCall.roomId,
      targetUid: peer.uid,
      granted: !currentlyGranted,
    });
    notify(
      !currentlyGranted
        ? lang === 'hi'
          ? `${peer.name} को इस कॉल में 1 बार स्क्रीन शेयर की अनुमति दी गई।`
          : `Granted ${peer.name} 1-time screen share permission for this call.`
        : lang === 'hi'
          ? `${peer.name} की स्क्रीन शेयर अनुमति हटाई गई।`
          : `Revoked screen share permission for ${peer.name}.`,
      'success',
    );
  };

  const respondToScreenRequest = (allowed: boolean) => {
    if (!activeCall || !incomingScreenRequest) return;
    realtimeClient.send({
      type: 'room:screen-respond',
      roomId: activeCall.roomId,
      targetUid: incomingScreenRequest.fromUid,
      allowed,
    });
    setIncomingScreenRequest(null);
  };

  const toggleHandRaise = () => {
    const next = !handRaised;
    setHandRaised(next);
    realtimeClient.send({
      type: 'room:hand-raise',
      roomId: activeCall.roomId,
      active: next,
    });
  };

  const toggleSabhaBroadcast = () => {
    if (!isPastorOrAdmin) return;
    const next = !sabhaBroadcast;
    setSabhaBroadcast(next);
    realtimeClient.send({
      type: 'room:sabha-mode',
      roomId: activeCall.roomId,
      enabled: next,
      isHost: true,
    });
  };

  const handleMuteAll = () => {
    if (!isPastorOrAdmin) return;
    realtimeClient.send({
      type: 'room:mute-all',
      roomId: activeCall.roomId,
      isHost: true,
    });
    notify(lang === 'hi' ? 'सभी प्रतिभागियों के माइक म्यूट किए गए।' : 'All participant microphones muted.', 'success');
  };

  const togglePeerStage = (peer: PeerEntry) => {
    if (!isPastorOrAdmin) return;
    realtimeClient.send({
      type: 'room:stage-promote',
      roomId: activeCall.roomId,
      targetUid: peer.uid,
      onStage: !peer.onStage,
      isHost: true,
    });
  };

  const sendRoomChat = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = chatInput.trim();
    if (!clean) return;
    realtimeClient.send({
      type: 'room:chat',
      roomId: activeCall.roomId,
      text: clean.slice(0, 500),
    });
    setChatInput('');
  };

  const toggleRecordingConsent = (explicit?: boolean) => {
    const next = typeof explicit === 'boolean' ? explicit : !recordingConsent;
    setRecordingConsent(next);
    realtimeClient.send({
      type: 'room:recording-consent',
      roomId: activeCall.roomId,
      consented: next,
    });
    setIncomingRecordingRequest(null);
  };

  const detectRecordingMode = (): 'audio' | 'video' => {
    const hasVideoIntent =
      activeCall.callType.includes('video') ||
      camOnRef.current ||
      screenOnRef.current ||
      peersRef.current.some(
        (p) =>
          Boolean(p.relayFrame) ||
          Boolean(p.stream?.getVideoTracks().some((t) => t.readyState === 'live')),
      );
    return hasVideoIntent ? 'video' : 'audio';
  };

  const beginCallRecording = () => {
    if (recorderRef.current || !activeCall) return;
    const mode = detectRecordingMode();
    try {
      const controller = startCallRecording({
        mode,
        callTitle: activeCall.title || 'Church Call',
        getLocalStream: () => localStreamRef.current,
        getScreenStream: () => screenStreamRef.current,
        getPeers: () => peersRef.current,
        getLocalName: () => profile?.fullName || (lang === 'hi' ? 'आप' : 'You'),
        isCamOn: () => camOnRef.current,
        isScreenOn: () => screenOnRef.current,
        onStop: (saved) => {
          recorderRef.current = null;
          setIsRecording(false);
          if (saved) {
            notify(
              mode === 'video'
                ? lang === 'hi'
                  ? 'वीडियो और ऑडियो कॉल रिकॉर्डिंग सेव हो गई!'
                  : 'Video + Audio call recording saved!'
                : lang === 'hi'
                  ? 'ऑडियो कॉल रिकॉर्डिंग सेव हो गई!'
                  : 'Audio call recording saved!',
              'success',
            );
          }
        },
        onError: () => {
          notify(
            lang === 'hi'
              ? 'रिकॉर्डिंग इस ब्राउज़र में उपलब्ध नहीं है।'
              : 'Recording is not supported in this browser.',
            'error',
          );
        },
      });
      recorderRef.current = controller;
      setRecordingMode(mode);
      setRecordingSec(0);
      setIsRecording(true);
      notify(
        mode === 'video'
          ? lang === 'hi'
            ? 'वीडियो + ऑडियो रिकॉर्डिंग शुरू हो गई।'
            : 'Video + Audio recording started.'
          : lang === 'hi'
            ? 'ऑडियो रिकॉर्डिंग शुरू हो गई (दोनों आवाज़ें रिकॉर्ड हो रही हैं)।'
            : 'Audio recording started (capturing all voices).',
        'info',
      );
    } catch {
      notify(lang === 'hi' ? 'रिकॉर्डिंग इस ब्राउज़र में उपलब्ध नहीं है।' : 'Recording not supported here.', 'error');
    }
  };

  useEffect(() => {
    if (!isRecording) return;
    const id = window.setInterval(() => setRecordingSec((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [isRecording]);

  // If user pressed Record while waiting for peer consent, auto-start immediately once all consent
  useEffect(() => {
    if (!pendingAutoRecordRef.current || isRecording) return;
    const allConsented = recordingConsent && peers.every((p) => p.consented);
    if (allConsented) {
      pendingAutoRecordRef.current = false;
      beginCallRecording();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordingConsent, peers, isRecording]);

  const toggleRecording = () => {
    if (isRecording) {
      pendingAutoRecordRef.current = false;
      recorderRef.current?.stop();
      setIsRecording(false);
      return;
    }
    if (!recordingConsent) {
      toggleRecordingConsent(true);
    }
    const pendingPeers = peers.filter((p) => !p.consented);
    if (pendingPeers.length > 0) {
      pendingAutoRecordRef.current = true;
      const mode = detectRecordingMode();
      realtimeClient.send({
        type: 'room:recording-request',
        roomId: activeCall.roomId,
        mode,
      });
      notify(
        lang === 'hi'
          ? 'दूसरे प्रतिभागी को रिकॉर्डिंग अनुमति अनुरोध भेजा गया — सहमति मिलते ही रिकॉर्डिंग शुरू हो जाएगी।'
          : 'Recording permission requested — recording starts automatically as soon as peer allows.',
        'info',
      );
      return;
    }
    beginCallRecording();
  };

  const totalCount = peers.length + 1;
  const raisedCount = peers.filter((p) => p.handRaised).length;

  return (
    <div className="fixed inset-0 z-[80] bg-[#0D1117] text-white flex flex-col">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3 border-b border-white/10">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-sm sm:text-base font-semibold truncate">{activeCall.title}</h2>
            {isRecording && (
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-red-600 text-white text-[11px] font-bold shrink-0 tabular-nums animate-pulse">
                <span className="w-2 h-2 rounded-full bg-white" />
                REC {String(Math.floor(recordingSec / 60)).padStart(2, '0')}:
                {String(recordingSec % 60).padStart(2, '0')} ·{' '}
                {recordingMode === 'video' ? (lang === 'hi' ? 'वीडियो+ऑडियो' : 'Video+Audio') : lang === 'hi' ? 'ऑडियो' : 'Audio'}
              </span>
            )}
            <span
              className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold shrink-0 ${
                audioQualityTier === 'hd'
                  ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-200'
                  : audioQualityTier === 'balanced'
                    ? 'bg-sky-950/70 border-sky-500/40 text-sky-200'
                    : 'bg-amber-950/70 border-amber-500/40 text-amber-200'
              }`}
              title={
                lang === 'hi'
                  ? 'Opus 48kHz HD वॉइस + नॉइज़ कैंसिलेशन + ऑटो-रिकवरी सक्रिय'
                  : 'Opus 48kHz HD Voice with FEC, noise suppression & auto recovery'
              }
            >
              {audioQualityTier === 'hd'
                ? lang === 'hi' ? 'HD आवाज़' : 'HD Voice'
                : audioQualityTier === 'balanced'
                  ? lang === 'hi' ? 'साफ़ आवाज़' : 'Clear Audio'
                  : lang === 'hi' ? 'वॉइस सेवर' : 'Voice Saver'}
            </span>
            {(sabhaBroadcast || activeCall.isMeeting) && (
              <span className="px-2 py-0.5 rounded-md bg-emerald-900/70 border border-emerald-500/40 text-emerald-200 text-[10px] font-semibold shrink-0">
                {sabhaBroadcast
                  ? lang === 'hi' ? 'सभा प्रसारण (100)' : 'Sabha Broadcast (100)'
                  : lang === 'hi' ? '100 क्षमता' : '100 Max'}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400">
            Room: <span className="font-mono">{activeCall.roomId}</span> · {totalCount} / {maxParticipants}{' '}
            {lang === 'hi' ? 'प्रतिभागी' : 'participants'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isPastorOrAdmin && (
            <>
              <button
                type="button"
                onClick={toggleSabhaBroadcast}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 cursor-pointer ${
                  sabhaBroadcast
                    ? 'border-emerald-500/60 bg-emerald-950/60 text-emerald-200'
                    : 'border-white/20 text-slate-200 hover:bg-white/10'
                }`}
                title={lang === 'hi' ? '100 लोगों के लिए सभा प्रसारण मोड' : 'Sabha 100-User Broadcast Mode'}
              >
                <Radio className="w-3.5 h-3.5" />
                <span className="hidden md:inline">
                  {sabhaBroadcast
                    ? lang === 'hi' ? 'सभा मोड: चालू' : 'Sabha: ON'
                    : lang === 'hi' ? 'सभा 100 मोड' : 'Sabha 100'}
                </span>
              </button>

              <button
                type="button"
                onClick={handleMuteAll}
                className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-white/20 text-slate-200 hover:bg-white/10 flex items-center gap-1.5 cursor-pointer"
                title={lang === 'hi' ? 'सभी को म्यूट करें' : 'Mute All Participants'}
              >
                <VolumeX className="w-3.5 h-3.5" />
                <span className="hidden md:inline">{lang === 'hi' ? 'सब म्यूट' : 'Mute All'}</span>
              </button>

              <button
                type="button"
                onClick={async () => {
                  const params = new URLSearchParams({
                    call: activeCall.roomId,
                    type: activeCall.callType,
                    title: activeCall.title.slice(0, 80),
                  });
                  const shareUrl = `${window.location.origin}/?${params.toString()}`;
                  try {
                    if (navigator.clipboard?.writeText) {
                      await navigator.clipboard.writeText(shareUrl);
                    }
                    setCopiedLink(true);
                    notify(lang === 'hi' ? 'मीटिंग लिंक कॉपी हो गया!' : 'Meeting link copied!', 'success');
                    setTimeout(() => setCopiedLink(false), 2000);
                  } catch {
                    notify(lang === 'hi' ? 'लिंक कॉपी नहीं हो सका।' : 'Could not copy link.', 'error');
                  }
                }}
                className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-white/20 text-slate-200 hover:bg-white/10 flex items-center gap-1.5 cursor-pointer"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">
                  {copiedLink ? (lang === 'hi' ? 'कॉपी हुआ' : 'Copied') : lang === 'hi' ? 'लिंक कॉपी' : 'Copy Link'}
                </span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setSidePanel((p) => (p === 'participants' ? 'none' : 'participants'))}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 cursor-pointer ${
              sidePanel === 'participants'
                ? 'border-[#C59D5F] bg-[#C59D5F]/20 text-[#F4DDA8]'
                : 'border-white/20 text-slate-200 hover:bg-white/10'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>{totalCount}/100</span>
            {raisedCount > 0 && (
              <span className="px-1.5 py-0.2 rounded bg-amber-500 text-black text-[10px] font-bold">
                ✋{raisedCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setSidePanel((p) => (p === 'chat' ? 'none' : 'chat'))}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 cursor-pointer ${
              sidePanel === 'chat'
                ? 'border-[#C59D5F] bg-[#C59D5F]/20 text-[#F4DDA8]'
                : 'border-white/20 text-slate-200 hover:bg-white/10'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{lang === 'hi' ? 'चैट' : 'Chat'}</span>
          </button>

          <button
            type="button"
            onClick={() => toggleRecordingConsent()}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 cursor-pointer ${
              recordingConsent
                ? 'border-emerald-500/60 bg-emerald-950/60 text-emerald-200'
                : 'border-white/20 text-slate-200 hover:bg-white/10'
            }`}
            title={lang === 'hi' ? 'रिकॉर्डिंग की अनुमति दें' : 'Give Recording Consent'}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">
              {recordingConsent
                ? lang === 'hi' ? 'रिकॉर्डिंग सहमति दी' : 'Consent Given'
                : lang === 'hi' ? 'रिकॉर्डिंग सहमति' : 'Allow Rec'}
            </span>
          </button>
        </div>
      </div>

      {mediaError && (
        <div className="bg-amber-900/60 text-amber-100 text-xs px-5 py-2 text-center">
          {mediaError}
        </div>
      )}

      {incomingRecordingRequest && (
        <div className="z-20 bg-[#1B2A3D] border-b-2 border-red-500 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs shadow-lg">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-full bg-red-600/25 border border-red-400/60 flex items-center justify-center shrink-0">
              <Disc className="w-4 h-4 text-red-300 animate-pulse" />
            </div>
            <div className="min-w-0">
              <div className="text-[10px] uppercase tracking-wider font-bold text-red-300">
                {lang === 'hi' ? 'कॉल रिकॉर्डिंग अनुमति अनुरोध' : 'Call Recording Permission Request'}
              </div>
              <span className="text-white font-medium">
                {incomingRecordingRequest.mode === 'video'
                  ? lang === 'hi'
                    ? `${incomingRecordingRequest.name} इस वीडियो कॉल (वीडियो + ऑडियो) को रिकॉर्ड करना चाहते हैं। क्या आप अनुमति देते हैं?`
                    : `${incomingRecordingRequest.name} wants to record this video call (video + audio). Allow recording?`
                  : lang === 'hi'
                    ? `${incomingRecordingRequest.name} इस ऑडियो कॉल को रिकॉर्ड करना चाहते हैं। क्या आप अनुमति देते हैं?`
                    : `${incomingRecordingRequest.name} wants to record this audio call. Allow recording?`}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => toggleRecordingConsent(true)}
              className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer"
            >
              {lang === 'hi' ? 'अनुमति दें' : 'Allow'}
            </button>
            <button
              type="button"
              onClick={() => toggleRecordingConsent(false)}
              className="px-3.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white font-medium cursor-pointer"
            >
              {lang === 'hi' ? 'अस्वीकार' : 'Decline'}
            </button>
          </div>
        </div>
      )}

      {incomingScreenRequest && (
        <div className="z-20 bg-[#1E3A5F] border-b-2 border-[#C59D5F] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs shadow-lg">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-full bg-[#C59D5F]/20 border border-[#C59D5F]/60 flex items-center justify-center shrink-0">
              <MonitorUp className="w-4 h-4 text-[#F4DDA8]" />
            </div>
            <div className="min-w-0">
              <div className="text-[10px] uppercase tracking-wider font-bold text-[#F4DDA8]">
                {incomingScreenRequest.isHostApproval
                  ? lang === 'hi' ? 'होस्ट अनुमति अनुरोध' : 'Host Permission Request'
                  : lang === 'hi' ? 'स्क्रीन शेयर अनुमति अनुरोध' : 'Screen Share Request'}
              </div>
              <span className="text-white font-medium">
                {lang === 'hi'
                  ? `${incomingScreenRequest.fromName} अपनी स्क्रीन शेयर करना चाहते हैं। क्या आप सिर्फ इस कॉल में 1 बार की अनुमति देते हैं?`
                  : `${incomingScreenRequest.fromName} wants to share their screen. Allow 1-time permission for this call?`}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => respondToScreenRequest(true)}
              className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer"
            >
              {lang === 'hi' ? 'अनुमति दें' : 'Allow'}
            </button>
            <button
              type="button"
              onClick={() => respondToScreenRequest(false)}
              className="px-3.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white font-medium cursor-pointer"
            >
              {lang === 'hi' ? 'अस्वीकार' : 'Deny'}
            </button>
          </div>
        </div>
      )}

      {/* Persistent hidden audio elements so EVERY peer's voice keeps playing cleanly across grid/fullscreen/pages */}
      {peers.map((peer) => (
        <RemoteAudioPlayer key={`aud-${peer.uid}`} peer={peer} speakerMuted={speakerMuted} />
      ))}

      {/* Main Content + Side Panel */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <div className="flex-1 flex flex-col min-w-0 relative">
          {fullscreenTargetUid ? (
            /* Full-Screen Focused Participant Stage — Scroll/Swipe UP to minimize back to Grid */
            <div
              className="flex-1 flex flex-col min-h-0 bg-black relative overflow-hidden"
              onTouchStart={(e) => {
                const t = e.touches?.[0];
                if (!t) return;
                // Ignore touches starting inside the bottom quick-switch strip
                if ((e.target as HTMLElement)?.closest('[data-fs-strip="true"]')) {
                  fsSwipeRef.current = null;
                  return;
                }
                fsSwipeRef.current = { startX: t.clientX, startY: t.clientY, dy: 0 };
              }}
              onTouchMove={(e) => {
                const st = fsSwipeRef.current;
                const t = e.touches?.[0];
                if (!st || !t) return;
                const rawDx = t.clientX - st.startX;
                const rawDy = t.clientY - st.startY;
                if (rawDy < -8 && Math.abs(rawDy) > Math.abs(rawDx)) {
                  st.dy = Math.max(-140, rawDy);
                  setFsDragY(st.dy);
                } else if (st.dy < 0 && rawDy >= 0) {
                  st.dy = 0;
                  setFsDragY(0);
                }
              }}
              onTouchEnd={() => {
                const st = fsSwipeRef.current;
                fsSwipeRef.current = null;
                setFsDragY(0);
                if (st && st.dy <= -55) {
                  setFullscreenTargetUid(null);
                }
              }}
              onTouchCancel={() => {
                fsSwipeRef.current = null;
                setFsDragY(0);
              }}
              onWheel={(e) => {
                // Scrolling UP on desktop/trackpad also minimizes back to all-users grid
                if (e.deltaY < -35) {
                  setFullscreenTargetUid(null);
                }
              }}
            >
              <div
                className="flex-1 relative min-h-0 flex items-center justify-center overflow-hidden will-change-transform"
                style={{
                  transform: fsDragY < 0 ? `translateY(${fsDragY * 0.45}px) scale(${Math.max(0.9, 1 + fsDragY / 700)})` : 'none',
                  transition: fsDragY < 0 ? 'none' : 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)',
                }}
              >
                {fullscreenTargetUid === '__self__' ? (
                  <>
                    <video
                      ref={localVideoRef}
                      autoPlay
                      muted
                      playsInline
                      className={`w-full h-full ${
                        fullscreenContain || screenOn ? 'object-contain' : 'object-cover'
                      } ${camOn || screenOn ? '' : 'hidden'} ${
                        flipSelfCam && cameraFacing === 'user' && !screenOn ? 'scale-x-[-1]' : ''
                      }`}
                    />
                    {!camOn && !screenOn && (
                      <div className="text-center p-6">
                        <div className="w-24 h-24 rounded-full bg-[#1E3A5F] flex items-center justify-center mx-auto text-3xl font-bold">
                          {(profile?.fullName || 'U').slice(0, 1).toUpperCase()}
                        </div>
                        <div className="mt-4 text-base font-semibold text-white">
                          {profile?.fullName || 'You'} ({lang === 'hi' ? 'आप' : 'You'})
                        </div>
                        <div className="text-xs text-slate-400 mt-1">
                          {lang === 'hi' ? 'कैमरा बंद है' : 'Camera is off'}
                        </div>
                      </div>
                    )}
                  </>
                ) : fullscreenPeer ? (
                  <RemotePeerTile
                    peer={fullscreenPeer}
                    hostUid={hostUid}
                    isSharingScreen={screenShareActiveUid === fullscreenPeer.uid}
                    fullscreenMode
                    containMode={fullscreenContain}
                    flipVideo={flipRemoteCam && screenShareActiveUid !== fullscreenPeer.uid}
                    onExitFullscreen={() => setFullscreenTargetUid(null)}
                    lang={lang}
                  />
                ) : null}

                {/* Floating Top Overlay Bar inside Full-Screen */}
                <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2 pointer-events-none z-20">
                  <div className="pointer-events-auto inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-black/65 backdrop-blur-sm border border-white/15 text-xs font-semibold text-white max-w-[60%]">
                    <span className="truncate">
                      {fullscreenTargetUid === '__self__'
                        ? `${profile?.fullName || 'You'} (${lang === 'hi' ? 'आप' : 'You'})`
                        : fullscreenPeer?.name || ''}
                    </span>
                    <span className="text-[10px] text-emerald-300 shrink-0">
                      {lang === 'hi' ? 'फुल स्क्रीन' : 'Full Screen'}
                    </span>
                  </div>

                  <div className="pointer-events-auto flex items-center gap-1.5">
                    {!screenOn && (
                      <button
                        type="button"
                        disabled={switchingCamera}
                        onClick={() => void switchCameraFacing()}
                        className="px-2.5 py-1.5 rounded-full bg-black/65 hover:bg-black/80 disabled:opacity-50 text-white border border-white/20 backdrop-blur-sm text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                        title={lang === 'hi' ? 'फ्रंट / बैक कैमरा बदलें' : 'Switch Front / Back Camera'}
                      >
                        <SwitchCamera className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">
                          {cameraFacing === 'user' ? (lang === 'hi' ? 'बैक' : 'Back') : lang === 'hi' ? 'फ्रंट' : 'Front'}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (fullscreenTargetUid === '__self__') setFlipSelfCam((v) => !v);
                        else setFlipRemoteCam((v) => !v);
                      }}
                      className={`px-2.5 py-1.5 rounded-full text-xs font-medium inline-flex items-center gap-1 cursor-pointer border backdrop-blur-sm ${
                        (fullscreenTargetUid === '__self__' ? flipSelfCam : flipRemoteCam)
                          ? 'bg-[#C59D5F] text-black border-[#C59D5F]'
                          : 'bg-black/65 hover:bg-black/80 text-white border-white/20'
                      }`}
                      title={lang === 'hi' ? 'कैमरा सीधा / पलटें' : 'Straight / Flip Camera'}
                    >
                      <FlipHorizontal2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">
                        {lang === 'hi' ? 'सीधा करें' : 'Flip'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setFullscreenContain((v) => !v)}
                      className="px-2.5 py-1.5 rounded-full bg-black/65 hover:bg-black/80 text-white border border-white/20 backdrop-blur-sm text-xs font-medium cursor-pointer hidden sm:inline-flex"
                    >
                      {fullscreenContain ? (lang === 'hi' ? 'पूरा भरें' : 'Fill') : lang === 'hi' ? 'पूरा चेहरा' : 'Fit'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSidePanel((p) => (p === 'participants' ? 'none' : 'participants'))}
                      className="px-2.5 py-1.5 rounded-full bg-black/65 hover:bg-black/80 text-white border border-white/20 backdrop-blur-sm text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                      title={lang === 'hi' ? 'लिस्ट से दूसरा यूज़र चुनें' : 'Switch from list'}
                    >
                      <Users className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">{lang === 'hi' ? 'सूची' : 'List'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setFullscreenTargetUid(null)}
                      className="px-2.5 py-1.5 rounded-full bg-white text-black hover:bg-slate-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer shadow"
                      title={lang === 'hi' ? 'छोटा करें / ग्रिड देखें' : 'Exit Full Screen'}
                    >
                      <Minimize2 className="w-3.5 h-3.5" />
                      <span>{lang === 'hi' ? 'ग्रिड' : 'Exit'}</span>
                    </button>
                  </div>
                </div>

                {/* Subtle swipe/scroll-up minimize hint */}
                <button
                  type="button"
                  onClick={() => setFullscreenTargetUid(null)}
                  className="absolute bottom-2.5 left-1/2 -translate-x-1/2 z-20 px-3 py-1 rounded-full bg-black/60 hover:bg-black/80 text-white/90 text-[10.5px] font-medium border border-white/15 backdrop-blur-sm cursor-pointer whitespace-nowrap"
                >
                  {lang === 'hi' ? '↑ ऊपर स्क्रॉल करें: सभी यूज़र' : '↑ Swipe up: All users'}
                </button>
              </div>

              {/* Compact Quick-Switch Strip at Bottom of Fullscreen */}
              <div data-fs-strip="true" className="px-3 py-2 bg-[#0F131A]/95 border-t border-white/10 flex items-center gap-2 overflow-x-auto">
                <button
                  type="button"
                  onClick={() => openFullscreenParticipant('__self__')}
                  className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-medium border flex items-center gap-1.5 cursor-pointer transition-colors ${
                    fullscreenTargetUid === '__self__'
                      ? 'bg-[#C59D5F] text-black border-[#C59D5F]'
                      : 'bg-white/10 text-slate-200 border-white/15 hover:bg-white/20'
                  }`}
                >
                  <span className="w-5 h-5 rounded-full bg-[#1E3A5F] text-white text-[10px] font-bold flex items-center justify-center">
                    {(profile?.fullName || 'U').slice(0, 1).toUpperCase()}
                  </span>
                  <span>{lang === 'hi' ? 'आप' : 'You'}</span>
                </button>
                {sortedPeers.map((p) => (
                  <button
                    key={`fs-chip-${p.uid}`}
                    type="button"
                    onClick={() => openFullscreenParticipant(p.uid)}
                    className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-medium border flex items-center gap-1.5 cursor-pointer transition-colors ${
                      fullscreenTargetUid === p.uid
                        ? 'bg-emerald-500 text-black border-emerald-400 font-semibold'
                        : 'bg-white/10 text-slate-200 border-white/15 hover:bg-white/20'
                    }`}
                  >
                    <span className="w-5 h-5 rounded-full bg-[#2C4F7A] text-white text-[10px] font-bold flex items-center justify-center">
                      {p.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="max-w-[110px] truncate">{p.name}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              <div className="flex-1 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 overflow-y-auto content-start">
                {/* Local User Tile — Tap anywhere to open big Full-Screen view */}
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => openFullscreenParticipant('__self__')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      openFullscreenParticipant('__self__');
                    }
                  }}
                  title={lang === 'hi' ? 'बड़ा देखने के लिए टैप करें' : 'Tap to expand'}
                  className="relative rounded-2xl overflow-hidden bg-[#192231] border border-white/10 hover:border-emerald-400/60 min-h-[210px] flex items-center justify-center group cursor-pointer transition-colors"
                >
                  <video
                    ref={localVideoRef}
                    autoPlay
                    muted
                    playsInline
                    className={`w-full h-full object-cover ${camOn || screenOn ? '' : 'hidden'} ${
                      flipSelfCam && cameraFacing === 'user' && !screenOn ? 'scale-x-[-1]' : ''
                    }`}
                  />
                  {!camOn && !screenOn && (
                    <div className="text-center p-4">
                      <div className="w-16 h-16 rounded-full bg-[#1E3A5F] flex items-center justify-center mx-auto text-xl font-bold">
                        {(profile?.fullName || 'U').slice(0, 1).toUpperCase()}
                      </div>
                      <div className="mt-3 text-sm text-slate-300">{profile?.fullName || 'You'}</div>
                      <div className="text-[11px] text-slate-400 mt-1">
                        {selfOnStage || isPastorOrAdmin
                          ? lang === 'hi' ? 'वक्ता / स्टेज' : 'Speaker / Stage'
                          : lang === 'hi' ? 'श्रोता मोड' : 'Audience Mode'}
                      </div>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openFullscreenParticipant('__self__');
                    }}
                    title={lang === 'hi' ? 'फुल स्क्रीन देखें' : 'View Full Screen'}
                    aria-label={lang === 'hi' ? 'फुल स्क्रीन देखें' : 'View Full Screen'}
                    className="absolute top-2.5 right-2.5 p-2 rounded-full bg-black/55 hover:bg-black/80 text-white border border-white/15 cursor-pointer transition-colors"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </button>
                  <div className="absolute bottom-3 left-3 px-2.5 py-1 rounded-md bg-black/65 text-xs flex items-center gap-1.5">
                    <span>{lang === 'hi' ? 'आप' : 'You'}</span>
                    {screenOn && <span>· Screen</span>}
                    {handRaised && <span>· ✋</span>}
                  </div>
                </div>

                {visiblePeers.map((peer) => (
                  <RemotePeerTile
                    key={peer.uid}
                    peer={peer}
                    hostUid={hostUid}
                    isSharingScreen={screenShareActiveUid === peer.uid}
                    flipVideo={flipRemoteCam && screenShareActiveUid !== peer.uid}
                    onOpenFullscreen={() => openFullscreenParticipant(peer.uid)}
                    lang={lang}
                  />
                ))}

                {peers.length === 0 && (
                  <div className="rounded-2xl border border-dashed border-white/15 flex flex-col items-center justify-center min-h-[210px] text-slate-300 p-6 text-center gap-2">
                    {isDirectOutgoing && !callAnswered ? (
                      <>
                        <div className="w-16 h-16 rounded-full bg-[#1E3A5F] border-4 border-[#C59D5F] flex items-center justify-center animate-bounce shadow-lg">
                          <PhoneCall className="w-7 h-7 text-[#F4DDA8]" />
                        </div>
                        <p className="text-base font-semibold text-white mt-1">{activeCall.title}</p>
                        <p className="text-sm text-[#F4DDA8] font-medium">
                          {lang === 'hi' ? 'रिंग बज रही है...' : 'Ringing...'}
                        </p>
                        <span className="mt-1 inline-flex items-center px-3 py-1 rounded-lg bg-white/10 text-xs font-semibold text-amber-300">
                          {lang === 'hi'
                            ? `समय शेष: ${ringSecondsLeft} सेकंड`
                            : `Auto-ends in ${ringSecondsLeft}s`}
                        </span>
                      </>
                    ) : (
                      <>
                        <Users className="w-8 h-8 mb-1 opacity-60 text-slate-400" />
                        <p className="text-sm text-slate-400">
                          {lang === 'hi'
                            ? 'अन्य प्रतिभागियों (100 तक) के जुड़ने की प्रतीक्षा है...'
                            : 'Waiting for other participants (up to 100) to join...'}
                        </p>
                      </>
                    )}
                  </div>
                )}
              </div>

              {totalPages > 1 && (
                <div className="px-4 py-2 border-t border-white/10 flex items-center justify-center gap-3 text-xs text-slate-300">
                  <button
                    type="button"
                    disabled={safePage === 0}
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                    className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    {lang === 'hi' ? 'पिछला' : 'Prev'}
                  </button>
                  <span>
                    {lang === 'hi' ? 'पेज' : 'Page'} {safePage + 1} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages - 1}
                    onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                    className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                  >
                    {lang === 'hi' ? 'अगला' : 'Next'}
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {/* Participants / Live Chat Side Drawer */}
        {sidePanel !== 'none' && (
          <div className="w-full sm:w-80 border-l border-white/10 bg-[#121720] flex flex-col shrink-0">
            <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
              <span className="text-xs font-semibold">
                {sidePanel === 'participants'
                  ? `${lang === 'hi' ? 'प्रतिभागी सूची' : 'Participants'} (${totalCount}/100)`
                  : lang === 'hi' ? 'लाइव मीटिंग चैट' : 'Live Meeting Chat'}
              </span>
              <button
                type="button"
                onClick={() => setSidePanel('none')}
                className="p-1 rounded-lg hover:bg-white/10 text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {sidePanel === 'participants' ? (
              <div className="flex-1 flex flex-col min-h-0">
                <div className="p-3 border-b border-white/10">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      value={participantSearch}
                      onChange={(e) => setParticipantSearch(e.target.value)}
                      placeholder={lang === 'hi' ? 'नाम खोजें...' : 'Search participant...'}
                      className="w-full h-9 pl-8 pr-3 rounded-lg bg-white/5 border border-white/10 text-xs text-white placeholder:text-slate-400"
                    />
                  </div>
                </div>
                <div className="flex-1 overflow-y-auto divide-y divide-white/5">
                  <div className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs bg-white/5">
                    <button
                      type="button"
                      onClick={() => openFullscreenParticipant('__self__')}
                      className="min-w-0 flex-1 text-left cursor-pointer hover:opacity-90"
                    >
                      <div className="font-semibold truncate">{profile?.fullName || 'You'} ({lang === 'hi' ? 'आप' : 'You'})</div>
                      <div className="text-[10px] text-slate-400">
                        {isPastorOrAdmin
                          ? lang === 'hi' ? 'होस्ट / वक्ता' : 'Host / Speaker'
                          : selfOnStage
                            ? lang === 'hi' ? 'स्टेज पर' : 'On Stage'
                            : lang === 'hi' ? 'श्रोता' : 'Audience'}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        fullscreenTargetUid === '__self__'
                          ? setFullscreenTargetUid(null)
                          : openFullscreenParticipant('__self__')
                      }
                      className={`px-2 py-1 rounded-md text-[10px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer ${
                        fullscreenTargetUid === '__self__'
                          ? 'bg-[#C59D5F] text-black'
                          : 'bg-white/10 hover:bg-emerald-600 text-slate-100'
                      }`}
                      title={lang === 'hi' ? 'फुल स्क्रीन देखें' : 'View Full Screen'}
                    >
                      {fullscreenTargetUid === '__self__' ? (
                        <>
                          <Minimize2 className="w-3 h-3" />
                          <span>{lang === 'hi' ? 'छोटा' : 'Exit'}</span>
                        </>
                      ) : (
                        <>
                          <Maximize2 className="w-3 h-3" />
                          <span>{lang === 'hi' ? 'फुल स्क्रीन' : 'Full'}</span>
                        </>
                      )}
                    </button>
                  </div>
                  {filteredParticipants.map((p) => (
                    <div
                      key={p.uid}
                      className={`px-4 py-2.5 flex items-center justify-between gap-2 text-xs ${
                        fullscreenTargetUid === p.uid ? 'bg-emerald-950/50' : ''
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => openFullscreenParticipant(p.uid)}
                        className="min-w-0 flex-1 text-left cursor-pointer hover:opacity-90"
                      >
                        <div className="font-medium truncate flex items-center gap-1.5">
                          <span className="truncate">{p.name}</span>
                          {p.handRaised && <span title="Hand raised">✋</span>}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {p.isHost || p.uid === hostUid
                            ? lang === 'hi' ? 'होस्ट' : 'Host'
                            : p.onStage
                              ? lang === 'hi' ? 'स्टेज वक्ता' : 'Stage Speaker'
                              : lang === 'hi' ? 'श्रोता' : 'Listener'}
                          {screenShareActiveUid === p.uid
                            ? lang === 'hi' ? ' · स्क्रीन शेयर चालू' : ' · Sharing Screen'
                            : screenShareGrantedUids.has(p.uid)
                              ? lang === 'hi' ? ' · 1 बार स्क्रीन अनुमति' : ' · 1x Screen Allowed'
                              : ''}
                        </div>
                      </button>
                      <div className="flex flex-col sm:flex-row items-end sm:items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            fullscreenTargetUid === p.uid
                              ? setFullscreenTargetUid(null)
                              : openFullscreenParticipant(p.uid)
                          }
                          title={lang === 'hi' ? 'फुल स्क्रीन देखें' : 'View Full Screen'}
                          className={`px-2 py-1 rounded-md text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                            fullscreenTargetUid === p.uid
                              ? 'bg-emerald-500 text-black'
                              : 'bg-white/10 hover:bg-emerald-600 text-slate-100'
                          }`}
                        >
                          {fullscreenTargetUid === p.uid ? (
                            <>
                              <Minimize2 className="w-3 h-3" />
                              <span>{lang === 'hi' ? 'छोटा' : 'Exit'}</span>
                            </>
                          ) : (
                            <>
                              <Maximize2 className="w-3 h-3" />
                              <span>{lang === 'hi' ? 'बड़ा' : 'Full'}</span>
                            </>
                          )}
                        </button>
                        {canManagePeerScreen && p.uid !== hostUid && p.uid !== firebaseUser?.uid && (
                          <>
                            <button
                              type="button"
                              onClick={() => togglePeerScreenGrant(p)}
                              title={lang === 'hi' ? 'सिर्फ इस कॉल में 1 बार स्क्रीन शेयर अनुमति' : '1-time screen share permission for this call'}
                              className={`px-2 py-1 rounded-md text-[10px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                                screenShareGrantedUids.has(p.uid) || screenShareActiveUid === p.uid
                                  ? 'bg-amber-500/25 border border-amber-400/50 text-amber-200 hover:bg-amber-500/35'
                                  : 'bg-white/10 text-slate-200 hover:bg-emerald-700/80'
                              }`}
                            >
                              <MonitorUp className="w-3 h-3" />
                              {screenShareGrantedUids.has(p.uid) || screenShareActiveUid === p.uid
                                ? lang === 'hi' ? 'रोकें' : 'Revoke'
                                : lang === 'hi' ? 'स्क्रीन' : 'Screen'}
                            </button>
                            {(isPastorOrAdmin || hostUid === firebaseUser?.uid) && (
                              <button
                                type="button"
                                onClick={() => togglePeerStage(p)}
                                className={`px-2 py-1 rounded-md text-[10px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                                  p.onStage
                                    ? 'bg-white/10 text-slate-200 hover:bg-white/20'
                                    : 'bg-[#1E3A5F] text-white hover:bg-[#284D7D]'
                                }`}
                              >
                                {p.onStage ? <UserMinus className="w-3 h-3" /> : <UserCheck className="w-3 h-3" />}
                                {p.onStage
                                  ? lang === 'hi' ? 'हटाएं' : 'Remove'
                                  : lang === 'hi' ? 'स्टेज' : 'Stage'}
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex-1 flex flex-col min-h-0">
                <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
                  {chatMessages.length === 0 ? (
                    <div className="text-xs text-slate-400 text-center py-6">
                      {lang === 'hi' ? 'अभी कोई संदेश नहीं — बातचीत शुरू करें।' : 'No messages yet — say hello!'}
                    </div>
                  ) : (
                    chatMessages.map((m) => (
                      <div key={m.id} className="rounded-xl bg-white/5 px-3 py-2 text-xs">
                        <div className="font-semibold text-[#C59D5F]">{m.name}</div>
                        <div className="text-slate-200 mt-0.5 break-words">{m.text}</div>
                      </div>
                    ))
                  )}
                </div>
                <form onSubmit={sendRoomChat} className="p-3 border-t border-white/10 flex gap-2">
                  <input
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder={lang === 'hi' ? 'संदेश लिखें...' : 'Type message...'}
                    className="flex-1 h-9 px-3 rounded-lg bg-white/5 border border-white/10 text-xs text-white"
                  />
                  <button
                    type="submit"
                    className="h-9 px-3 rounded-lg bg-[#1E3A5F] hover:bg-[#274B7A] text-white cursor-pointer flex items-center justify-center"
                  >
                    <Send className="w-3.5 h-3.5" />
                  </button>
                </form>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Controls */}
      <div className="px-4 py-3.5 border-t border-white/10 flex flex-wrap items-center justify-center gap-2.5 sm:gap-3">
        <button
          onClick={toggleMic}
          className={`h-11 w-11 sm:h-12 sm:w-12 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
            micOn ? 'bg-white/15 hover:bg-white/25' : 'bg-red-600 hover:bg-red-700'
          }`}
          title="Mic"
        >
          {micOn ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5" />}
        </button>
        <button
          onClick={() => {
            const next = !speakerMuted;
            setSpeakerMuted(next);
            if (voiceChainRef.current) {
              voiceChainRef.current.gain.gain.value = next ? 0 : 1.15;
            }
          }}
          className={`h-11 w-11 sm:h-12 sm:w-12 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
            speakerMuted ? 'bg-amber-600 hover:bg-amber-700' : 'bg-white/15 hover:bg-white/25'
          }`}
          title={speakerMuted ? (lang === 'hi' ? 'स्पीकर चालू करें' : 'Unmute Speaker') : lang === 'hi' ? 'स्पीकर म्यूट करें' : 'Mute Speaker'}
        >
          {speakerMuted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
        </button>
        <button
          onClick={toggleCam}
          className={`h-11 w-11 sm:h-12 sm:w-12 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
            camOn ? 'bg-white/15 hover:bg-white/25' : 'bg-red-600 hover:bg-red-700'
          }`}
          title="Camera"
        >
          {camOn ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
        </button>
        <button
          type="button"
          disabled={switchingCamera}
          onClick={() => void switchCameraFacing()}
          className={`h-11 sm:h-12 px-3 rounded-full flex items-center gap-1.5 text-xs font-medium cursor-pointer transition-colors disabled:opacity-50 ${
            cameraFacing === 'environment' ? 'bg-emerald-600 hover:bg-emerald-700 text-white' : 'bg-white/15 hover:bg-white/25'
          }`}
          title={lang === 'hi' ? 'फ्रंट / बैक कैमरा बदलें' : 'Switch Front / Back Camera'}
        >
          <SwitchCamera className={`w-4 h-4 ${switchingCamera ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">
            {cameraFacing === 'user' ? (lang === 'hi' ? 'बैक कैमरा' : 'Back') : lang === 'hi' ? 'फ्रंट कैमरा' : 'Front'}
          </span>
        </button>
        <button
          type="button"
          onClick={() => {
            const next = !(flipSelfCam && flipRemoteCam);
            setFlipSelfCam(next);
            setFlipRemoteCam(next);
          }}
          className={`h-11 sm:h-12 px-3 rounded-full flex items-center gap-1.5 text-xs font-medium cursor-pointer transition-colors ${
            flipSelfCam || flipRemoteCam ? 'bg-[#C59D5F] text-black' : 'bg-white/15 hover:bg-white/25'
          }`}
          title={lang === 'hi' ? 'मिरर पलटें / सीधा करें (आप और मित्र दोनों)' : 'Mirror / Straighten Camera (You & Partner)'}
        >
          <FlipHorizontal2 className="w-4 h-4" />
          <span className="hidden md:inline">
            {flipSelfCam || flipRemoteCam ? (lang === 'hi' ? 'सीधा चालू' : 'Straight') : lang === 'hi' ? 'पलटें' : 'Flip'}
          </span>
        </button>
        <button
          onClick={toggleHandRaise}
          className={`h-11 sm:h-12 px-3.5 rounded-full flex items-center gap-1.5 text-xs font-medium cursor-pointer transition-colors ${
            handRaised ? 'bg-amber-500 text-black' : 'bg-white/15 hover:bg-white/25'
          }`}
          title={lang === 'hi' ? 'हाथ उठाएं' : 'Raise Hand'}
        >
          <Hand className="w-4 h-4" />
          <span className="hidden sm:inline">{lang === 'hi' ? 'हाथ उठाएं' : 'Raise Hand'}</span>
        </button>
        <button
          onClick={toggleScreenShare}
          className={`h-11 sm:h-12 px-3.5 rounded-full flex items-center gap-2 text-xs font-medium cursor-pointer transition-colors ${
            screenOn
              ? 'bg-[#C59D5F] text-black'
              : screenShareGranted && !isPastorOrAdmin && hostUid !== firebaseUser?.uid
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white animate-pulse ring-2 ring-emerald-300/60'
                : screenShareRequestPending
                  ? 'bg-amber-600/80 text-white'
                  : 'bg-white/15 hover:bg-white/25'
          }`}
          title={
            screenOn
              ? lang === 'hi' ? 'स्क्रीन शेयर रोकें' : 'Stop Screen Share'
              : canShareScreenDirectly
                ? lang === 'hi' ? 'स्क्रीन शेयर करें' : 'Share Screen'
                : lang === 'hi' ? 'स्क्रीन शेयर की अनुमति मांगें' : 'Request Screen Share'
          }
        >
          <MonitorUp className="w-4 h-4" />
          <span className="hidden sm:inline">
            {screenOn
              ? lang === 'hi' ? 'स्क्रीन रोकें' : 'Stop Share'
              : screenShareGranted && !isPastorOrAdmin && hostUid !== firebaseUser?.uid
                ? lang === 'hi' ? 'स्क्रीन शेयर (1x)' : 'Share (1x)'
                : screenShareRequestPending
                  ? lang === 'hi' ? 'अनुमति प्रतीक्षा...' : 'Waiting...'
                  : canShareScreenDirectly
                    ? lang === 'hi' ? 'स्क्रीन शेयर' : 'Share Screen'
                    : lang === 'hi' ? 'स्क्रीन अनुमति' : 'Request Screen'}
          </span>
        </button>
        <button
          onClick={toggleRecording}
          className={`h-11 sm:h-12 px-3.5 rounded-full flex items-center gap-2 text-xs font-medium cursor-pointer transition-colors ${
            isRecording ? 'bg-red-600 text-white animate-pulse' : 'bg-white/15 hover:bg-white/25'
          }`}
          title={
            isRecording
              ? lang === 'hi' ? 'रिकॉर्डिंग रोकें और सेव करें' : 'Stop & Save Recording'
              : lang === 'hi' ? 'कॉल रिकॉर्ड करें (ऑडियो / वीडियो+ऑडियो)' : 'Record Call (Audio / Video+Audio)'
          }
        >
          <Disc className="w-4 h-4" />
          <span>
            {isRecording
              ? `${lang === 'hi' ? 'रोकें' : 'Stop'} ${String(Math.floor(recordingSec / 60)).padStart(2, '0')}:${String(recordingSec % 60).padStart(2, '0')}`
              : lang === 'hi' ? 'रिकॉर्ड' : 'Record'}
          </span>
        </button>
        <button
          onClick={() => endCall(callAnswered ? 'ended' : 'missed')}
          className="h-11 sm:h-12 px-5 rounded-full bg-red-600 hover:bg-red-700 flex items-center gap-2 text-sm font-semibold cursor-pointer"
        >
          <PhoneOff className="w-4 h-4" />
          {lang === 'hi' ? 'समाप्त' : 'Leave'}
        </button>
      </div>
    </div>
  );
};

const RemoteAudioPlayer: React.FC<{
  peer: PeerEntry;
  speakerMuted?: boolean;
}> = ({ peer, speakerMuted = false }) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !peer.stream) return;
    const audioTracks = peer.stream.getAudioTracks();
    if (audioTracks.length === 0) return;
    el.srcObject = new MediaStream(audioTracks);
    el.volume = 1.0;
    el.muted = Boolean(speakerMuted);
    el.play().catch(() => {});
  }, [peer.stream, speakerMuted]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.muted = Boolean(speakerMuted);
    }
  }, [speakerMuted]);

  return <audio ref={audioRef} autoPlay playsInline className="hidden" />;
};

const RemotePeerTile: React.FC<{
  peer: PeerEntry;
  hostUid: string;
  isSharingScreen?: boolean;
  fullscreenMode?: boolean;
  containMode?: boolean;
  flipVideo?: boolean;
  onOpenFullscreen?: () => void;
  onExitFullscreen?: () => void;
  lang: 'hi' | 'en';
}> = ({
  peer,
  hostUid,
  isSharingScreen,
  fullscreenMode = false,
  containMode = false,
  flipVideo = false,
  onOpenFullscreen,
  onExitFullscreen,
  lang,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);

  // Attach video stream muted so audio plays exclusively through the persistent <RemoteAudioPlayer> (zero doubling)
  useEffect(() => {
    if (videoRef.current && peer.stream) {
      videoRef.current.srcObject = peer.stream;
    }
  }, [peer.stream, fullscreenMode]);

  // Lightweight live speaking indicator for WhatsApp-like feedback
  useEffect(() => {
    if (!peer.stream || peer.stream.getAudioTracks().length === 0) {
      setIsSpeaking(false);
      return;
    }
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;

    let rafId = 0;
    let ctx: AudioContext | null = null;
    let source: MediaStreamAudioSourceNode | null = null;
    let analyser: AnalyserNode | null = null;
    try {
      ctx = new Ctx();
      source = ctx.createMediaStreamSource(new MediaStream(peer.stream.getAudioTracks()));
      analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      let lastCheck = 0;
      const tick = (ts: number) => {
        if (ts - lastCheck > 140 && analyser) {
          lastCheck = ts;
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) sum += data[i];
          const avg = sum / data.length;
          setIsSpeaking(avg > 14);
        }
        rafId = window.requestAnimationFrame(tick);
      };
      rafId = window.requestAnimationFrame(tick);
    } catch {
      // ignore analyser errors
    }
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      try {
        source?.disconnect();
        analyser?.disconnect();
        ctx?.close().catch(() => {});
      } catch {
        // ignore cleanup errors
      }
    };
  }, [peer.stream]);

  const mediaFitClass = isSharingScreen || (fullscreenMode && containMode) ? 'object-contain bg-black' : 'object-cover';
  const flipClass = flipVideo ? 'scale-x-[-1]' : '';

  return (
    <div
      className={`relative overflow-hidden flex items-center justify-center transition-shadow ${
        fullscreenMode
          ? 'w-full h-full bg-black'
          : `rounded-2xl bg-[#192231] border min-h-[210px] ${
              onOpenFullscreen ? 'cursor-pointer hover:border-emerald-400/60' : ''
            } ${
              isSharingScreen
                ? 'border-[#C59D5F] ring-2 ring-[#C59D5F]/50 sm:col-span-2'
                : isSpeaking
                  ? 'border-emerald-400 ring-2 ring-emerald-400/50'
                  : 'border-white/10'
            }`
      }`}
      onClick={!fullscreenMode && onOpenFullscreen ? onOpenFullscreen : undefined}
      role={!fullscreenMode && onOpenFullscreen ? 'button' : undefined}
      tabIndex={!fullscreenMode && onOpenFullscreen ? 0 : undefined}
      onKeyDown={
        !fullscreenMode && onOpenFullscreen
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onOpenFullscreen();
              }
            }
          : undefined
      }
      title={!fullscreenMode && onOpenFullscreen ? (lang === 'hi' ? 'बड़ा देखने के लिए टैप करें' : 'Tap to expand') : undefined}
    >
      {peer.stream ? (
        <video
          ref={videoRef}
          autoPlay
          muted
          playsInline
          className={`w-full h-full ${mediaFitClass} ${flipClass}`}
        />
      ) : peer.relayFrame ? (
        <img
          src={peer.relayFrame}
          alt={peer.name}
          className={`w-full h-full ${mediaFitClass} ${flipClass}`}
        />
      ) : (
        <div className="text-center p-4">
          <div
            className={`${fullscreenMode ? 'w-24 h-24 text-3xl' : 'w-16 h-16 text-xl'} rounded-full bg-[#2C4F7A] flex items-center justify-center mx-auto font-bold transition-transform ${
              isSpeaking ? 'scale-105 ring-4 ring-emerald-400/50' : ''
            }`}
          >
            {peer.name.slice(0, 1).toUpperCase()}
          </div>
          <div className={`mt-3 ${fullscreenMode ? 'text-base font-semibold text-white' : 'text-sm text-slate-300'}`}>
            {peer.name}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            {peer.isHost || peer.uid === hostUid
              ? lang === 'hi' ? 'होस्ट / वक्ता' : 'Host / Speaker'
              : peer.onStage
                ? lang === 'hi' ? 'स्टेज पर' : 'On Stage'
                : lang === 'hi' ? 'श्रोता जुड़े हैं' : 'Listening'}
          </div>
        </div>
      )}
      {!fullscreenMode && onOpenFullscreen && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpenFullscreen();
          }}
          title={lang === 'hi' ? 'फुल स्क्रीन देखें' : 'View Full Screen'}
          aria-label={lang === 'hi' ? 'फुल स्क्रीन देखें' : 'View Full Screen'}
          className="absolute top-2.5 right-2.5 p-2 rounded-full bg-black/55 hover:bg-black/80 text-white border border-white/15 cursor-pointer transition-colors"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
      )}
      {fullscreenMode && onExitFullscreen && (
        <button
          type="button"
          onClick={onExitFullscreen}
          className="sr-only"
          aria-label="Exit fullscreen"
        />
      )}
      <div className="absolute bottom-3 left-3 px-2.5 py-1 rounded-md bg-black/65 text-xs flex items-center gap-1.5">
        {isSpeaking && <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />}
        <span>{peer.name}</span>
        {isSharingScreen && <span className="text-[#F4DDA8] font-semibold">· 🖥️ Screen</span>}
        {peer.handRaised && <span>· ✋</span>}
        {peer.consented && <span>· Rec OK</span>}
      </div>
    </div>
  );
};
