"use client";

import ChangePasswordCard from '@/components/account/ChangePasswordCard'
import PauseAccountCard from '@/components/account/PauseAccountCard'
import DeleteAccountCard from '@/components/account/DeleteAccountCard'
import { PauseCircle, Trash2, PenLine } from 'lucide-react'
import TaglineAboutEditor from '@/components/tutor/TaglineAboutEditor'
import FileUpload from '@/components/FileUpload';
import LiveSelfieCapture from '@/components/tutor/LiveSelfieCapture';
import { compressUnder1MB } from '@/lib/imageCompress';
import PasswordInput from '@/components/ui/PasswordInput'
import { useJobTitles } from '@/lib/jobTitles'
import { useCityAreas } from '@/lib/cityAreas'
import { areasForCity } from '@/lib/cityAreasCore'

import Avatar from '@/components/Avatar'
import Link from 'next/link'
import {
  X, Plus, Save, ArrowRight, BadgeCheck, ShieldAlert,
  Smartphone, CreditCard, Image as ImageIcon, Camera, BookOpen, MapPin, ShieldCheck,
  GraduationCap, Award, Briefcase, Mail, Tags, CalendarDays, Lock, UserRound, Wallet, MessageCircle, Home,
} from 'lucide-react'
import IdentityCard from '@/components/identity/IdentityCard'
import DocLockNotice, { combinedView } from '@/components/identity/DocLockNotice'
import { canPick } from '@/lib/docLockCore'
import { StatusCard, StepHeader, SettingsRow } from '@/components/tutor/SettingsPieces'
import { type CardStatus } from '@/lib/tutorSettingsCopy'
import ExperienceEditor from '@/components/tutor/ExperienceEditor'
import { experienceAnswered, experienceSummary } from '@/lib/experienceEditCore'
import { postProfileSave, experienceSavePayload, jobTypesPayload, feePayload, subjectsPayload, locationPayload, namesPayload } from '@/lib/editProfileSave'
import { FEE_MIN_DEFAULT, FEE_MAX_DEFAULT, validateFeeRange, feeLabelOf } from '@/lib/fee'
import { FormChecklist, ChecklistStatus } from '@/components/forms/FormChecklist'
import { checklistReady, type ChecklistItem } from '@/lib/formChecklist'
import type { DocumentStatuses, DocState } from '@/lib/tutorDocuments'
import { labelsForMasterIds } from '@/lib/taxonomy'
import { L } from '@/lib/onboarding/copy'
import TimeSlotGrid from '@/components/forms/TimeSlotGrid'
import { availabilityToSlots, slotsToAvailabilityList, formatSlots, type DaySlot } from '@/lib/timeSlots'
import SubjectLevelEditor from '@/components/tutor/SubjectLevelEditor'
import MainSubjectCard from '@/components/tutor/MainSubjectCard'
import TutorCitiesEditor, { type CitiesState } from '@/components/tutor/TutorCitiesEditor'
import CredentialEditor, { type Credential } from '@/components/tutor/CredentialEditor'
import { parseCredential, serializeCredential } from '@/lib/degrees'
import EmailCard from '@/components/account/EmailCard'
import type { Identity } from '@/lib/identity'
import { formatPkMobile, isSyntheticEmail, normalisePkMobile } from '@/lib/phone'
import { WHATSAPP_SAME_LABEL, whatsappSameDefault, whatsappToSave } from '@/lib/mobileVerifyCore'
import { reportSilentFailure } from '@/lib/silentFailure'
import MemberLockBox from '@/components/account/MemberLockBox'
import Breadcrumbs from '@/components/Breadcrumbs'
import { SUPPORT_WHATSAPP_DISPLAY, memberLockWhatsappHref, type MemberLockField } from '@/lib/memberLocksCore'
import { maskEmailDisplay, maskPhoneDisplay } from '@/lib/contactMaskCore'
import { maskCnic } from '@/lib/cnic'
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useRouter } from "next/navigation";
import CompletionLine, { type CompletionLineItem } from '@/components/profile/CompletionLine'
import { groupStepCount } from '@/lib/profileRequired'
import { formatName } from '@/lib/formatName'
import { TextLinesSkeleton } from '@/components/Skeletons'
import { usePhotoCropUpload } from '@/components/photo/usePhotoCropUpload'
import HidePhotoToggle from '@/components/tutor/HidePhotoToggle'
import WhatsAppUpdatesCard from '@/components/tutor/WhatsAppUpdatesCard'
import HomeAddressCard from '@/components/account/HomeAddressCard'
import { PHOTO_STEP_EXPLAIN } from '@/lib/photoPrivacyCore'
import { SELFIE_CHECKED_LABEL, showSelfieChecked } from '@/lib/selfieOptionalCore'
import { EDIT_PROFILE_LOCK_LINE } from '@/lib/editProfileCopyCore'

// Tutor settings — ONE SAVE PER CARD (PR 3b §2.6). Each card owns its fields and
// its own Save button, showing "Saved." or the error inline; there is no
// page-wide Save. Change password keeps its own button. Photos, the identity
// card and the video persist on their own action (upload / submit / save), so
// they carry no separate Save.
//
// PR62 — the cards are GROUPED into Step 1 (required) and Step 2 (optional), each
// with a simple count, and each card shows its own state (Completed / Missing /
// Waiting for approval / Rejected) with Urdu underneath. Once every Step 2 item
// is complete the page becomes a two-column tile grid (tap a tile to edit that
// card). This is PRESENTATION ONLY: every save/write path, API route, validation
// and permission is exactly as before, and nothing here changes who is listed,
// badges, Browse, search, sitemap or indexing.

export default function TutorSettingsPage() {
  const supabase = createClient();
  const router = useRouter();
  const { map: cityMap } = useCityAreas();
  const { titles: jobTitles } = useJobTitles();
  const [tutorEmail, setTutorEmail] = useState("");
  const [userId, setUserId] = useState("");
  const [uploading, setUploading] = useState(false);
  const [identity, setIdentity] = useState<Identity | null>(null);

  // PR62 — read-only signals for the per-card status badges. None of these are
  // written here; they only decide green / red / waiting on each card.
  const [statuses, setStatuses] = useState<DocumentStatuses | null>(null);
  // A replaced approved photo waiting for the Owner (owner, 4 Nov 2026).
  const [pendingPhoto, setPendingPhoto] = useState<string | null>(null);
  const [experienceYears, setExperienceYears] = useState<number | null>(null);
  // Tagline & About (owner, 2 Nov 2026, Part F).
  const [headline, setHeadline] = useState('');
  const [bio, setBio] = useState('');
  // Monthly fee range (PR67) — the two fields, prefilled from the saved values.
  const [feeMin, setFeeMin] = useState("");
  const [feeMax, setFeeMax] = useState("");
  // Multiple areas (PR68). `areas` is the flattened list (status/summary/lock).
  const [areas, setAreas] = useState<string[]>([]);
  // PR85: up to 2 cities each with areas. `initialLoc` seeds the editor;
  // `locState` is the editor's live state, sent on save.
  const [initialLoc, setInitialLoc] = useState<{ cities: string[]; areasByCity: Record<string, string[]> }>({ cities: [], areasByCity: {} });
  const [locState, setLocState] = useState<CitiesState | null>(null);
  const [realEmail, setRealEmail] = useState("");
  const [emailVerified, setEmailVerified] = useState(false);
  // Tile mode (once every Step 2 item is done): which card's form is open.
  const [openCard, setOpenCard] = useState<string | null>(null);
  // The shared completion rule (owner, 4 Nov 2026): the top line and the step
  // counts read the server's answer, fetched on load, after each save and when
  // the tab comes back into view.
  const [completionInfo, setCompletionInfo] = useState<{ percent: number; missing: CompletionLineItem[] } | null>(null);
  const loadCompletion = useCallback(() => {
    fetch('/api/profile/completion', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (j && typeof j.percent === 'number') setCompletionInfo({ percent: j.percent, missing: j.missing ?? [] }); })
      .catch(() => {});
  }, []);
  useEffect(() => {
    loadCompletion();
    // ?open=<card> (a "what's missing" button elsewhere) opens that card.
    const k = new URLSearchParams(window.location.search).get('open');
    if (k) setOpenCard(k);
    const onFocus = () => loadCompletion();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [loadCompletion]);
  // PR77: scroll the tile that just expanded into view.
  const openTileRef = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    if (openCard && openTileRef.current) {
      openTileRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [openCard]);

  // Collapse-after-save (PR63 §C2): which collapsible cards are being edited. A
  // card with a saved value is shown collapsed (summary + Edit) until its key is
  // here; saving removes it again. Empty cards are never collapsed.
  const [editing, setEditing] = useState<Set<string>>(new Set());
  // Subject labels for the collapsed subjects summary (resolved from ids).
  const [subjectLabels, setSubjectLabels] = useState<string[]>([]);

  // Read-only verified mobile (PR 3b §2.2), from profiles.
  const [phoneNumber, setPhoneNumber] = useState("");
  const [phoneVerified, setPhoneVerified] = useState(false);
  // PR-43 Part B: "My WhatsApp number is the same as my mobile" — null = not touched (the default rule decides).
  const [waSameChoice, setWaSameChoice] = useState<boolean | null>(null);

  // Change Password
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordMsg, setPasswordMsg] = useState("");
  const [passwordLoading, setPasswordLoading] = useState(false);

  const [formData, setFormData] = useState({
    fullName: "",
    // Two names (owner, 5 Nov 2026): fullName above is the Name on CNIC here;
    // displayName is the optional name parents and tutors see.
    displayName: "",
    whatsapp: "",
    city: "",
    areaName: "",
    jobTypes: [] as string[],
    profileImage: "",
  });
  // The Name on CNIC locks once the CNIC is approved (lib/memberNamesCore).
  const [cnicNameLocked, setCnicNameLocked] = useState(false);
  const [selfiePreviewUrl, setSelfiePreviewUrl] = useState("");
  const [selfieBusy, setSelfieBusy] = useState(false);
  const [selfieError, setSelfieError] = useState("");
  // "Show my picture to parents" (PR70). Default on; read tolerantly from the
  // select('*') load so a not-yet-applied migration means "shown".
  const [showAvatar, setShowAvatar] = useState(true);
  // Picks the default avatar while there is no photo (lib/defaultAvatar).
  const [gender, setGender] = useState<string | null>(null);

  // Subjects are the tutor's taxonomy_master ids. `subjectIds` is the FINAL set
  // to save (the merge output); `existingSubjectIds` is the IMMUTABLE saved
  // baseline the level-first editor merges against (PR84), refreshed only after
  // a successful save.
  const [subjectIds, setSubjectIds] = useState<number[]>([]);
  const [existingSubjectIds, setExistingSubjectIds] = useState<number[]>([]);

  // Job-type demand, so the chips order by how much work each title has (§2.3).
  const [jobTypeDemand, setJobTypeDemand] = useState<Record<string, number>>({});

  // PR73 §A: availability is a list of day+slot pairs, edited with the shared grid.
  const [availabilityList, setAvailabilityList] = useState<DaySlot[]>([]);

  const [degrees, setDegrees] = useState<Credential[]>([]);
  const [certifications, setCertifications] = useState<Credential[]>([]);
  // PR106-B §11: paused degrees (from the onboarding editor) are NOT shown or
  // edited here, but are carried forward verbatim on save so they stay paused and
  // are never brought back. Kept as their raw stored elements.
  const [pausedDegrees, setPausedDegrees] = useState<unknown[]>([]);


  useEffect(() => {
    loadTutorProfile();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let live = true;
    fetch('/api/identity', { headers: { accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (live && j?.identity) setIdentity(j.identity as Identity);
      })
      .catch((e) => reportSilentFailure('TutorSettings.identity', e));
    fetch('/api/tutor/demand', { headers: { accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (live && j?.jobTypeDemand) setJobTypeDemand(j.jobTypeDemand as Record<string, number>);
      })
      .catch(() => {});
    // Approval statuses for CNIC / profile picture / selfie (PR60), read-only —
    // the same source the old status card used, now folded into each card.
    fetch('/api/tutor/document-status', { headers: { accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (live && j) setStatuses(j as DocumentStatuses);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  // Subject labels for the collapsed subjects summary (PR63 §C2), resolved from
  // the saved master ids. Read-only.
  useEffect(() => {
    let live = true;
    if (subjectIds.length === 0) {
      setSubjectLabels([]);
      return;
    }
    labelsForMasterIds(subjectIds)
      .then((ls) => {
        if (live) setSubjectLabels(ls);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [subjectIds]);

  const reloadStatuses = async () => {
    try {
      const r = await fetch('/api/tutor/document-status', { headers: { accept: 'application/json' } });
      if (r.ok) setStatuses((await r.json()) as DocumentStatuses);
    } catch {
      /* leave as-is */
    }
  };

  const loadTutorProfile = async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        router.replace('/login');
        return;
      }
      setUserId(user.id);
      setTutorEmail(user.email || "");

      const [{ data: prof }, { data: tp }, { data: subjRows }] = await Promise.all([
        supabase.from('profiles').select('phone_number, phone_verified_at, email, email_verified, whatsapp, avatar_pending_url, full_name, cnic_name, display_name, cnic_verified_at, verification_state').eq('id', user.id).maybeSingle(),
        supabase.from('tutor_profiles').select('*').eq('id', user.id).maybeSingle(),
        supabase.from('tutor_subjects').select('master_id').eq('tutor_id', user.id),
      ]);

      setPhoneNumber((prof?.phone_number as string) || "");
      setPhoneVerified(Boolean(prof?.phone_verified_at));

      // PR74 §C1: the confirmed state comes from the AUTH user (what EmailCard
      // shows), not profiles.email_verified, which can lag. A signed-in account
      // with a real (non-synthetic) email has confirmed it.
      const authEmail = user.email || "";
      const real = isSyntheticEmail(authEmail) ? "" : authEmail;
      setRealEmail(real);
      setEmailVerified(real !== "");
      setPendingPhoto((prof?.avatar_pending_url as string | null) ?? null);
      setHeadline((tp?.headline as string | null) ?? '');
      setBio((tp?.bio as string | null) ?? '');
      setExperienceYears(
        typeof tp?.experience_years === 'number' ? (tp.experience_years as number) : null,
      );
      const savedMin = (tp?.fee_min_pkr as number | null) ?? (tp?.hourly_rate_pkr as number | null);
      const savedMax = (tp?.fee_max_pkr as number | null) ?? (tp?.hourly_rate_pkr as number | null);
      setFeeMin(String(savedMin ?? FEE_MIN_DEFAULT));
      setFeeMax(String(savedMax ?? FEE_MAX_DEFAULT));

      // Areas (PR68/PR85): the tutor_areas list grouped by city (up to 2 cities).
      try {
        const { data: areaRows } = await supabase
          .from('tutor_areas')
          .select('city, area')
          .eq('tutor_id', user.id)
          .order('created_at');
        const mainCity = ((tp?.city as string) || '').trim();
        const abc: Record<string, string[]> = {};
        const order: string[] = [];
        for (const r of areaRows ?? []) {
          const c = ((r.city as string) || '').trim() || mainCity;
          const a = ((r.area as string) || '').trim();
          if (!c || !a) continue;
          if (!abc[c]) { abc[c] = []; order.push(c); }
          if (!abc[c].includes(a)) abc[c].push(a);
        }
        const cities = [mainCity, ...order.filter((c) => c.toLowerCase() !== mainCity.toLowerCase())].filter(Boolean);
        const flat = Object.values(abc).flat();
        setInitialLoc({ cities: cities.length > 0 ? cities : mainCity ? [mainCity] : [], areasByCity: abc });
        setAreas(flat.length > 0 ? flat : tp?.area ? [tp.area as string] : []);
      } catch {
        setInitialLoc({ cities: tp?.city ? [tp.city as string] : [], areasByCity: {} });
        setAreas(tp?.area ? [tp.area as string] : []);
      }

      if (tp) {
        setCnicNameLocked(!!prof?.cnic_verified_at || String(prof?.verification_state ?? '').toLowerCase() === 'approved');
        setFormData({
          fullName: (prof?.cnic_name as string) || (prof?.full_name as string) || tp.full_name || "",
          displayName: (prof?.display_name as string) || "",
          // PR86: profiles.whatsapp is canonical (onboarding + admin read it);
          // fall back to the legacy tutor_profiles.whatsapp_number.
          whatsapp: (prof?.whatsapp as string) || tp.whatsapp_number || "",
          // One city field for tutors: tutor_profiles.city is canonical (PR 3b §0).
          city: tp.city || "",
          areaName: tp.area || "",
          jobTypes: (tp.job_types as string[] | null) ?? [],
          profileImage: tp.avatar_url || "",
        });
        // Tolerant: `select('*')` simply omits show_avatar before the migration,
        // so undefined → shown (the default). Only an explicit false hides it.
        setShowAvatar((tp as { show_avatar?: boolean | null }).show_avatar !== false);
        setGender((tp as { gender?: string | null }).gender ?? null);

        const { data: selfieDoc } = await supabase
          .from('user_documents')
          .select('id')
          .eq('user_id', user.id)
          .eq('kind', 'selfie')
          .eq('status', 'active') // PR106-H3 §1.4
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (selfieDoc) setSelfiePreviewUrl(`/api/documents/${selfieDoc.id}/preview`);

        setAvailabilityList(availabilityToSlots(tp.availability_list));

        // PR74 §B: decode every stored shape (plain, object, nested JSON) to
        // clean fields, so a corrupted degree is never re-wrapped on Save.
        // PR106-B §11: carry the onboarding docId through, and keep PAUSED degrees
        // out of the editor (preserved separately, re-appended on save).
        const asDegree = (d: unknown) => {
          const c = parseCredential(d);
          return { title: c.title, institute: c.institute, year: c.year, fileName: c.fileName, fileUrl: c.fileUrl, docId: c.docId || undefined };
        };
        const asCert = (c: unknown) => {
          const p = parseCredential(c);
          return { title: p.title, issuer: p.institute, year: p.year, fileName: p.fileName, fileUrl: p.fileUrl };
        };
        const rawDegrees = Array.isArray(tp.degrees) ? (tp.degrees as unknown[]) : [];
        setDegrees(rawDegrees.filter((d) => !parseCredential(d).paused).map(asDegree));
        setPausedDegrees(rawDegrees.filter((d) => parseCredential(d).paused));
        setCertifications(Array.isArray(tp.certifications) ? tp.certifications.map(asCert) : []);
      }

      {
        const loaded = (subjRows ?? []).map((r) => r.master_id as number);
        setSubjectIds(loaded);
        setExistingSubjectIds(loaded);
      }
    } catch (err) {
      console.error("Error loading tutor profile:", err);
    }
  };

  // ------------------------------------------------------------- uploads ----
  // A public-bucket photo, saved to the profile straight away (there is no
  // page-wide save any more to persist it later).
  const uploadFileToCloud = async (file: File): Promise<string | null> => {
    if (!userId) return null;
    const fileExt = file.name.split('.').pop();
    const filePath = `${userId}-${Date.now()}.${fileExt}`;
    const { error } = await supabase.storage.from('tutor-media').upload(filePath, file, { upsert: true });
    if (error) throw new Error(error.message);
    const { data: { publicUrl } } = supabase.storage.from('tutor-media').getPublicUrl(filePath);
    return publicUrl;
  };

  // The crop step (owner, 11 Oct 2026): the photo and the framed square are both
  // stored; the profile uses the square. Closing the step changes nothing.
  const { dialog: photoCropDialog, cropAndUpload } = usePhotoCropUpload();

  const handleProfileImageChange = async (file: File) => {
    setUploading(true);
    try {
      const publicUrl = await cropAndUpload(file);
      if (publicUrl) {
        const wasApproved = statuses?.profilePic.status === 'approved';
        // Through the save route (owner, 10 Nov 2026), so a new photo is set to
        // waiting for review — a direct table write left it with no status.
        await postProfileSave({ tutorProfile: { avatar_url: publicUrl } });
        // An approved photo stays public until the Owner approves the new one
        // (migration 222 keeps it and holds this one as waiting).
        if (wasApproved) setPendingPhoto(publicUrl);
        else setFormData((prev) => ({ ...prev, profileImage: publicUrl }));
        void reloadStatuses();
      }
    } catch (e) {
      throw e instanceof Error ? e : new Error('Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleSelfieCapture = async (file: File) => {
    setSelfieBusy(true);
    setSelfieError("");
    try {
      // Compressed under 1 MB for BOTH the camera and gallery path (PR22 §3), so a
      // raw camera photo never trips the serverless body cap.
      const img = await compressUnder1MB(file);
      const body = new FormData();
      body.append('kind', 'selfie');
      body.append('file', img);
      const res = await fetch('/api/documents/upload', { method: 'POST', body });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.previewUrl) { setSelfiePreviewUrl(data.previewUrl); void reloadStatuses(); }
      else throw new Error(data?.error || 'That photo could not be uploaded. Try a JPG or PNG.');
    } catch (e) {
      setSelfieError(e instanceof Error ? e.message : 'That photo could not be uploaded.');
    } finally {
      setSelfieBusy(false);
    }
  };

  const uploadCredential = async (file: File): Promise<string> =>
    (await uploadFileToCloud(file)) ?? "";

  // ---------------------------------------------------------- card saves ----
  const tutorUpdate = async (patch: Record<string, unknown>) => {
    const { error } = await supabase.from('tutor_profiles').update(patch).eq('id', userId);
    if (error) throw new Error(error.message);
  };

  // Two names (owner, 5 Nov 2026): the Name on CNIC and the optional Display
  // name, saved through /api/profile/save (which checks the Display name). The
  // shown name (profiles.full_name, tutor_profiles.full_name) follows in the
  // database. WhatsApp (PR86) is required, stored normalised.
  const saveDetails = async () => {
    const wa = whatsappToSave(waSame, { phoneVerified, phone: phoneNumber }, formData.whatsapp);
    if (!wa) throw new Error('Add a valid WhatsApp number (Pakistani mobile format).');
    await postProfileSave(namesPayload({ cnicName: formData.fullName, displayName: formData.displayName, whatsapp: wa, cnicNameLocked }));
    setFormData((f) => ({ ...f, whatsapp: wa }));
  };

  const saveLocation = async () => {
    // PR85: up to 2 cities each with areas. The editor's live state is `locState`;
    // fall back to what was loaded if the editor has not reported yet.
    const s: CitiesState =
      locState ?? {
        mainCity: initialLoc.cities[0] ?? formData.city,
        cities: initialLoc.cities,
        areasByCity: initialLoc.areasByCity,
        valid: false,
      };
    if (!s.mainCity.trim()) {
      throw new Error('Add your main city — you are not shown to parents without it.');
    }
    if (!s.valid) {
      throw new Error('Add at least one area for every city you chose.');
    }
    await postProfileSave(locationPayload(s.mainCity, s.areasByCity));
    // Reflect the save locally so the summary/lock update without a reload.
    setFormData((f) => ({ ...f, city: s.mainCity }));
    setAreas(Object.values(s.areasByCity).flat());
    setInitialLoc({ cities: s.cities, areasByCity: s.areasByCity });
  };

  const saveJobTypes = () =>
    postProfileSave(jobTypesPayload(formData.jobTypes));

  const saveSubjects = async () => {
    await postProfileSave(subjectsPayload(subjectIds));
    // The just-saved set becomes the new baseline, so re-opening the editor
    // merges against what is actually stored (PR84).
    setExistingSubjectIds(subjectIds);
  };

  const saveAvailability = () => tutorUpdate({ availability_list: slotsToAvailabilityList(availabilityList) });
  // "Show my picture to parents" (PR70): flip immediately, write direct (RLS-scoped
  // to the tutor's own row). Tolerant of the not-yet-applied migration.
  const saveShowAvatar = async (value: boolean) => {
    setShowAvatar(value);
    try { await tutorUpdate({ show_avatar: value }); } catch { /* pre-migration or transient */ }
  };
  // PR106-B §11: write the active (edited) degrees PLUS the preserved paused ones
  // (re-serialised with paused:true), so a Settings save never resurrects or
  // rewrites a paused degree. docId on an active entry is carried through.
  const saveDegrees = () =>
    tutorUpdate({
      degrees: [
        ...degrees,
        ...pausedDegrees.map((d) => {
          const c = parseCredential(d);
          return serializeCredential({ title: c.title, docId: c.docId, paused: true });
        }),
      ],
    });
  const saveCertifications = () => tutorUpdate({ certifications });

  // Monthly fee range (PR67 §3): whole rupees, min ≤ max, saved to fee_min/fee_max.
  const parseFee = (s: string): number | null => {
    const digits = s.replace(/[^\d]/g, "");
    return digits === "" ? null : Number(digits);
  };
  const saveFee = async () => {
    const min = parseFee(feeMin);
    const max = parseFee(feeMax);
    const err = validateFeeRange(min, max);
    if (err) throw new Error(err.en);
    await postProfileSave(feePayload(min, max));
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) { setPasswordMsg("❌ New passwords do not match."); return; }
    if (newPassword.length < 6) { setPasswordMsg("❌ Password must be at least 6 characters."); return; }
    setPasswordLoading(true);
    setPasswordMsg("");
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      setPasswordMsg("✅ Password updated successfully!");
      setNewPassword(""); setConfirmPassword("");
    } catch (err) {
      setPasswordMsg("❌ Error: " + (err instanceof Error ? err.message : "Failed to update password"));
    } finally {
      setPasswordLoading(false);
    }
  };

  const orderedTitles = useMemo(
    () => [...jobTitles].sort((a, b) => (jobTypeDemand[b] ?? 0) - (jobTypeDemand[a] ?? 0)),
    [jobTitles, jobTypeDemand],
  );

  // ---- PR63 §C2: collapse-after-save --------------------------------------
  const openEdit = (key: string) => setEditing((s) => new Set(s).add(key));
  const collapse = (key: string) => {
    setEditing((s) => {
      const n = new Set(s);
      n.delete(key);
      return n;
    });
    // PR76 §D.1: Settings is always a tile grid — a card's form opens in place
    // (openCard) and Save shrinks it back to its square tile.
    setOpenCard((o) => (o === key ? null : o));
    // A save may have finished an item — read the shared numbers again.
    loadCompletion();
  };

  const short = (parts: string[], keep = 2): string => {
    const kept = parts.slice(0, keep).join(', ');
    return parts.length > keep ? `${kept} +${parts.length - keep} more` : kept;
  };

  // Collapsed summaries — plain text shown when a card has a saved value.
  const detailsSummary = formData.displayName.trim() || formData.fullName.trim();
  // PR85: "Lahore · DHA, Gulberg | Gujranwala · Model Town" (per city).
  const locSource =
    locState && locState.valid
      ? { cities: locState.cities, areasByCity: locState.areasByCity }
      : initialLoc;
  const locationSummary = locSource.cities.length
    ? locSource.cities.map((c) => `${c} · ${short(locSource.areasByCity[c] ?? [], 3)}`).join(' | ')
    : formData.city.trim();
  const subjectSummary = subjectLabels.length
    ? short(subjectLabels.map((l) => l.split(' — ').pop() ?? l))
    : subjectIds.length
      ? `${subjectIds.length} subjects`
      : '';
  const jobTypeSummary = formData.jobTypes.length ? short(formData.jobTypes) : '';
  const availabilitySummary = availabilityList.length
    ? formatSlots(availabilityList)
    : '';
  // PR74 §B: the plain line "BS Physics, Punjab University (2019)", never raw JSON.
  const credLine = (title: string, second: string, year: string) => {
    const head = [title, second].filter((x) => x && x.trim()).join(', ') || title.trim();
    return head && year.trim() ? `${head} (${year.trim()})` : head;
  };
  const degreesSummary = degrees.length
    ? short(degrees.map((d) => credLine(d.title, d.institute ?? '', d.year)).filter(Boolean)) || `${degrees.length} added`
    : '';
  const certsSummary = certifications.length
    ? short(certifications.map((c) => credLine(c.title, c.issuer ?? '', c.year)).filter(Boolean)) || `${certifications.length} added`
    : '';
  const feeSummary = feeLabelOf({ fee_min_pkr: parseFee(feeMin), fee_max_pkr: parseFee(feeMax) }) ?? '';

  // ---- PR62: per-card status (read-only; presentation only) ---------------
  // Maps a document approval state (CNIC / profile picture / selfie) to a card
  // status. An item uploaded but not yet reviewed reads "Waiting for approval".
  const docCard = (st: DocState | undefined, hasUploadOverride: boolean): CardStatus => {
    if (!st) return hasUploadOverride ? 'waiting' : 'missing';
    if (st.status === 'approved') return 'completed';
    if (st.status === 'rejected') return 'rejected';
    if (st.status === 'pending') return 'waiting';
    return st.hasUpload || hasUploadOverride ? 'waiting' : 'missing';
  };

  // PR-43 Part B: offered with a verified mobile; ticked by default unless a different WhatsApp number is saved.
  const waSameOffered = whatsappSameDefault({ phoneVerified, phone: phoneNumber, whatsapp: null });
  const waSame = waSameOffered && (waSameChoice ?? whatsappSameDefault({ phoneVerified, phone: phoneNumber, whatsapp: formData.whatsapp }));
  const mobileStatus: CardStatus = phoneVerified ? 'completed' : 'missing';
  const cnicStatus: CardStatus = docCard(statuses?.cnic, false);
  const profilePicStatus: CardStatus = docCard(statuses?.profilePic, !!formData.profileImage);
  // The selfie is optional (owner, 12 Nov 2026): no selfie is never "Missing".
  const selfieRaw: CardStatus = docCard(statuses?.selfie, !!selfiePreviewUrl);
  const selfieStatus: CardStatus = selfieRaw === 'missing' ? 'neutral' : selfieRaw;
  // Only the Mobile number, the CNIC and the Email are locked (owner, 4 Nov
  // 2026; lib/memberLocksCore). The approved CNIC stays locked unless staff
  // unlocked it (or a side was never uploaded). The profile photo and the
  // selfie can always be replaced: the new one waits for review while the
  // approved one stays on record (and, for the photo, public).
  const lockViews = statuses?.locks ?? null;
  const cnicViews = [lockViews?.cnicFront ?? 'open', lockViews?.cnicBack ?? 'open'] as const;
  const cnicReupload = cnicStatus === 'completed' && cnicViews.some((v) => canPick(v));
  const selfieView = lockViews?.selfie ?? 'open';
  const photoView = pendingPhoto ? 'waiting' : lockViews?.photo ?? 'open';
  const subjectsStatus: CardStatus = subjectIds.length > 0 ? 'completed' : 'missing';
  const locationStatus: CardStatus =
    formData.city.trim() && areas.length > 0 ? 'completed' : 'missing';
  // The Verification Fee card is gone from Edit Profile (owner, 4 Nov 2026):
  // paying it stays on the dashboard and /pay/choose.

  const jobTypeStatus: CardStatus = formData.jobTypes.length > 0 ? 'completed' : 'missing';
  const availabilityStatus: CardStatus = availabilityList.length > 0 ? 'completed' : 'missing';
  const degreesStatus: CardStatus = degrees.length > 0 ? 'completed' : 'missing';
  const certsStatus: CardStatus = certifications.length > 0 ? 'completed' : 'missing';
  const experienceStatus: CardStatus = experienceAnswered(experienceYears) ? 'completed' : 'missing';
  const feeMonthlyStatus: CardStatus = parseFee(feeMin) && parseFee(feeMax) ? 'completed' : 'missing';
  const emailStatus: CardStatus = realEmail && emailVerified ? 'completed' : 'missing';

  const step1All: CardDesc[] = [
    {
      key: 'mobile',
      status: mobileStatus,
      // Locked once verified (owner, 4 Nov 2026).
      locked: phoneVerified,
      lockedNote: <MemberLockBox field="mobile" value={maskPhoneDisplay(phoneNumber)} />,
      icon: <Smartphone size={20} aria-hidden />,
      body: (
        <div className="space-y-1">
          {phoneVerified ? (
            <MemberLockBox field="mobile" value={maskPhoneDisplay(phoneNumber)} />
          ) : (
            <Link
              href="/tutor/complete-profile?step=mobile"
              className="flex items-center gap-2 rounded-xl border border-gray-200 bg-tm-bg p-3 text-xs font-bold text-tm-navy transition-colors hover:border-tm-navy"
            >
              <ShieldAlert aria-hidden size={15} className="text-tm-red" />
              <span>{phoneNumber ? `${formatPkMobile(phoneNumber)} — not verified` : 'Add and verify your mobile number'}</span>
              <ArrowRight aria-hidden size={14} className="ml-auto shrink-0 text-tm-red" />
            </Link>
          )}
        </div>
      ),
    },
    {
      key: 'cnic',
      status: cnicStatus,
      locked: cnicStatus === 'completed' && !cnicReupload,
      lockedNote: <MemberLockBox field="cnic" value={maskCnic(identity?.cnicNumber ?? null)} />,
      reason: statuses?.cnic.reason,
      bare: true,
      icon: <CreditCard size={20} aria-hidden />,
      body: identity ? (
        <IdentityCard identity={identity} role="tutor" />
      ) : (
        <TextLinesSkeleton lines={2} />
      ),
    },
    {
      key: 'profilePic',
      status: profilePicStatus,
      reason: statuses?.profilePic.reason,
      icon: <ImageIcon size={20} aria-hidden />,
      body: (
        <div className="space-y-3">
          {photoCropDialog}
          {/* Always replaceable (owner, 4 Nov 2026). A replacement of an approved
              photo waits for the Owner; parents see the approved one until then. */}
          {photoView !== 'open' && <DocLockNotice view={photoView} doc="photo" />}
          {(
            <FileUpload
              label="Profile photo"
              acceptLabel="JPG or PNG"
              shape="square"
              changeLabel="Change photo"
              busy={uploading}
              clearAfterUpload
              maxBytes={15 * 1024 * 1024}
              onFile={handleProfileImageChange}
              currentPreview={
                <Avatar
                  name={formData.fullName}
                  src={pendingPhoto || formData.profileImage || null}
                  gender={gender}
                  decorative
                  ring=""
                  className="h-full w-full rounded-none text-2xl"
                />
              }
            />
          )}
          {/* The upload is required; what parents see is a choice (owner, 12 Nov 2026). */}
          <p className="text-sm text-gray-700">{PHOTO_STEP_EXPLAIN}</p>
          {/* The picture/selfie instruction (PR70 §4). */}
          <div className="rounded-xl bg-tm-tint-navy p-3">
            <p className="text-[11px] leading-relaxed text-tm-navy">{L.pictureNote.en}</p>
          </div>
          {/* "Hide my photo from parents" (owner, 17 Oct 2026; PR70's show_avatar,
              inverted). Off by default; always usable — it only hides the photo,
              never changes it. */}
          <div className="space-y-2">
            <HidePhotoToggle hidden={!showAvatar} onChange={(h) => void saveShowAvatar(!h)} />
            {!showAvatar && (
              <p className="text-[11px] font-bold text-tm-gold-ink">
                {L.hiddenFromParents.en}
              </p>
            )}
          </div>
        </div>
      ),
    },
    {
      key: 'selfie',
      status: selfieStatus,
      reason: statuses?.selfie.reason,
      icon: <Camera size={20} aria-hidden />,
      body: (
        <div className="space-y-1.5">
          {/* PR74 §C4: the full instruction lives on the profile-picture card;
              here, one line only. */}
          <p className="text-[11px] leading-relaxed text-gray-600">
            Only TutorMint’s verification team sees your selfie.
          </p>
          <p className="text-[11px] leading-relaxed text-gray-600">
            {showSelfieChecked(statuses?.selfie.status) ? SELFIE_CHECKED_LABEL : 'Optional. You can add it any time.'}
          </p>
          {selfieView !== 'open' && <DocLockNotice view={selfieView} doc="selfie" />}
          <div className="max-w-xs">
            <LiveSelfieCapture
              busy={selfieBusy}
              done={!!selfiePreviewUrl}
              preview={
                selfiePreviewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={selfiePreviewUrl} alt="Your verification selfie" className="h-full w-full object-cover" />
                ) : null
              }
              onCapture={(f) => void handleSelfieCapture(f)}
            />
          </div>
          {selfieError && (
            <p role="alert" className="text-[11px] font-bold text-tm-red">{selfieError}</p>
          )}
        </div>
      ),
    },
    {
      key: 'subjects',
      status: subjectsStatus,
      icon: <BookOpen size={20} aria-hidden />,
      collapsible: true,
      summary: subjectSummary,
      body: (
        <div className="space-y-3">
          <SubjectLevelEditor existing={existingSubjectIds} onChange={setSubjectIds} />
          <SaveBar onSave={saveSubjects} onSaved={() => collapse('subjects')}
            items={[{ en: 'Choose at least one subject', ur: 'کم از کم ایک مضمون منتخب کریں', done: subjectIds.length > 0 }]} />
        </div>
      ),
    },
    {
      key: 'location',
      status: locationStatus,
      icon: <MapPin size={20} aria-hidden />,
      collapsible: true,
      summary: locationSummary,
      body: (
        <div className="space-y-3">
          {/* PR85: up to 2 cities, each with its areas. */}
          <TutorCitiesEditor
            initialCities={initialLoc.cities}
            initialAreasByCity={initialLoc.areasByCity}
            onChange={setLocState}
          />
          <SaveBar onSave={saveLocation} onSaved={() => collapse('location')}
            items={[
              { en: 'Choose your main city', ur: 'اپنا مرکزی شہر منتخب کریں', done: !!(locState?.mainCity ?? initialLoc.cities[0] ?? '').trim() },
              { en: 'Add at least one area per city', ur: 'ہر شہر کے لیے کم از کم ایک علاقہ', done: locState ? locState.valid : areas.length > 0 },
            ]} />
        </div>
      ),
    },
  ];

  const step2Base: CardDesc[] = [
    {
      // PR-24: chosen from the profile; the tutor may pick another. Always set.
      key: 'mainSubject',
      status: 'completed',
      icon: <BookOpen size={20} aria-hidden />,
      collapsible: true,
      summary: 'Chosen from your profile — or pick your own',
      body: <MainSubjectCard />,
    },
    {
      key: 'about',
      status: headline.trim() && bio.trim() ? 'completed' : 'missing',
      icon: <PenLine size={20} aria-hidden />,
      collapsible: true,
      summary: headline.trim(),
      body: (
        <TaglineAboutEditor
          key={`${headline}|${bio.length}`}
          initialHeadline={headline}
          initialBio={bio}
          onSaved={(h, b) => {
            setHeadline(h);
            setBio(b);
            collapse('about');
          }}
        />
      ),
    },
    {
      key: 'jobType',
      status: jobTypeStatus,
      icon: <Tags size={20} aria-hidden />,
      collapsible: true,
      summary: jobTypeSummary,
      body: (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {orderedTitles.map((title) => {
              const on = formData.jobTypes.includes(title);
              return (
                <button
                  key={title}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    setFormData({
                      ...formData,
                      jobTypes: on
                        ? formData.jobTypes.filter((m) => m !== title)
                        : [...formData.jobTypes, title],
                    })
                  }
                  className={`inline-flex min-h-[44px] items-center rounded-xl border px-4 text-xs font-bold transition-colors ${
                    on
                      ? 'border-tm-green-deep/30 bg-tm-tint-green text-tm-green-deep'
                      : 'border-gray-200 bg-tm-bg text-gray-700 hover:bg-gray-100'
                  }`}
                >
                  {title}
                </button>
              );
            })}
          </div>
          <SaveBar onSave={saveJobTypes} onSaved={() => collapse('jobType')}
            items={[{ en: 'Choose at least one job type', ur: 'کم از کم ایک قسمِ کام منتخب کریں', done: formData.jobTypes.length > 0 }]} />
        </div>
      ),
    },
    {
      key: 'availability',
      status: availabilityStatus,
      icon: <CalendarDays size={20} aria-hidden />,
      collapsible: true,
      summary: availabilitySummary,
      body: (
        <div className="space-y-3">
          {/* PR73 §A: the shared 7×3 time-slot grid. */}
          <TimeSlotGrid value={availabilityList} onChange={setAvailabilityList} />
          <SaveBar onSave={saveAvailability} onSaved={() => collapse('availability')}
            items={[{ en: 'Pick at least one time you can teach', ur: 'کم از کم ایک وقت منتخب کریں جب آپ پڑھا سکیں', done: availabilityList.length > 0 }]} />
        </div>
      ),
    },
    {
      key: 'degrees',
      status: degreesStatus,
      icon: <GraduationCap size={20} aria-hidden />,
      collapsible: true,
      summary: degreesSummary,
      body: (
        <div className="space-y-3">
          <CredentialEditor
            items={degrees}
            onChange={setDegrees}
            uploadFile={uploadCredential}
            noun="degree"
            titlePlaceholder="Degree (e.g. BSc Mathematics)"
            field2Key="institute"
            field2Placeholder="Institute"
            addLabel="Add degree"
          />
          <SaveBar onSave={saveDegrees} onSaved={() => collapse('degrees')} />
        </div>
      ),
    },
    {
      key: 'certifications',
      status: certsStatus,
      icon: <Award size={20} aria-hidden />,
      collapsible: true,
      summary: certsSummary,
      body: (
        <div className="space-y-3">
          <CredentialEditor
            items={certifications}
            onChange={setCertifications}
            uploadFile={uploadCredential}
            noun="certification"
            titlePlaceholder="Certification"
            field2Key="issuer"
            field2Placeholder="Issuer"
            addLabel="Add certification"
          />
          <SaveBar onSave={saveCertifications} onSaved={() => collapse('certifications')} />
        </div>
      ),
    },
    {
      key: 'experience',
      status: experienceStatus,
      icon: <Briefcase size={20} aria-hidden />,
      // Editable at any time (owner, 4 Nov 2026 hotfix) — the onboarding bands.
      collapsible: true,
      summary: experienceSummary(experienceYears),
      body: (
        <ExperienceEditor
          key={String(experienceYears)}
          initialYears={experienceYears}
          onSave={(y) => postProfileSave(experienceSavePayload(y))}
          onSaved={(y) => {
            setExperienceYears(y);
            collapse('experience');
          }}
        />
      ),
    },
    {
      key: 'monthlyFee',
      status: feeMonthlyStatus,
      collapsible: true,
      summary: feeSummary,
      icon: <Wallet size={20} aria-hidden />,
      body: (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="block text-[11px] font-bold text-tm-navy">Minimum (Rs / month)</span>
              <input
                inputMode="numeric"
                value={feeMin}
                onChange={(e) => setFeeMin(e.target.value)}
                placeholder={String(FEE_MIN_DEFAULT)}
                className="w-full rounded-xl border border-gray-200 bg-tm-bg p-3 text-xs font-medium"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[11px] font-bold text-tm-navy">Maximum (Rs / month)</span>
              <input
                inputMode="numeric"
                value={feeMax}
                onChange={(e) => setFeeMax(e.target.value)}
                placeholder={String(FEE_MAX_DEFAULT)}
                className="w-full rounded-xl border border-gray-200 bg-tm-bg p-3 text-xs font-medium"
              />
            </label>
          </div>
          <SaveBar onSave={saveFee} onSaved={() => collapse('monthlyFee')}
            items={[
              { en: 'Enter your minimum monthly fee', ur: 'اپنی کم از کم ماہانہ فیس درج کریں', done: (parseFee(feeMin) ?? 0) > 0 },
              { en: 'Enter a maximum that is at least the minimum', ur: 'کم از کم کے برابر یا زیادہ حد درج کریں', done: validateFeeRange(parseFee(feeMin), parseFee(feeMax)) === null },
            ]} />
        </div>
      ),
    },
    {
      key: 'email',
      status: emailStatus,
      // Locked once a real email is on the account (owner, 4 Nov 2026).
      locked: !!realEmail,
      lockedNote: <MemberLockBox field="email" value={maskEmailDisplay(realEmail)} />,
      bare: true,
      icon: <Mail size={20} aria-hidden />,
      body: <EmailCard />,
    },
    // PR76 §D.2: the Intro video tile is removed from Settings (it is no longer a
    // completion item and is offered as an optional tile on the dashboard). It is
    // therefore out of the Step 2 count too, which is derived from this array.
  ];

  // PR-16 (owner): the selfie is optional — it sits in Step 2, last. Verified =
  // fee + approved CNIC + profile photo.
  const step1Cards: CardDesc[] = step1All.filter((c) => c.key !== 'selfie');
  const step2Cards: CardDesc[] = [...step2Base, ...step1All.filter((c) => c.key === 'selfie')];

  const accountCards: CardDesc[] = [
    {
      key: 'details',
      status: 'neutral',
      icon: <UserRound size={20} aria-hidden />,
      collapsible: true,
      summary: detailsSummary,
      body: (
        <div className="space-y-3">
          <label className="block">
            <span className="text-[11px] font-bold text-tm-navy">Name on CNIC</span>
            <input
              type="text"
              value={formData.fullName}
              disabled={cnicNameLocked}
              onChange={(e) => setFormData({ ...formData, fullName: e.target.value })}
              placeholder="Your name as on your CNIC"
              className="mt-1 w-full rounded-xl border border-gray-200 bg-tm-bg p-3 text-xs font-medium focus:border-tm-navy focus:outline-none disabled:bg-gray-100 disabled:text-gray-600"
            />
            <span className="mt-1 block text-[11px] text-gray-500">
              {cnicNameLocked
                ? 'Approved 🔒 To change your Name on CNIC, please contact our support.'
                : 'Used only to check your CNIC. Parents and tutors never see it.'}
            </span>
          </label>
          <label className="block">
            <span className="text-[11px] font-bold text-tm-navy">Display name (shown to parents and tutors)</span>
            <input
              type="text"
              value={formData.displayName}
              maxLength={60}
              onChange={(e) => setFormData({ ...formData, displayName: e.target.value })}
              placeholder="Optional"
              className="mt-1 w-full rounded-xl border border-gray-200 bg-tm-bg p-3 text-xs font-medium focus:border-tm-navy focus:outline-none"
            />
            <span className="mt-1 block text-[11px] text-gray-500">Leave empty to show your Name on CNIC.</span>
          </label>
          {waSameOffered && (
            <label data-wa-same="" className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-xl border border-gray-200 bg-white px-3 text-xs font-bold text-tm-navy">
              <input type="checkbox" checked={waSame} onChange={(e) => setWaSameChoice(e.target.checked)} className="h-5 w-5 shrink-0 accent-tm-green-deep" />
              {WHATSAPP_SAME_LABEL}
            </label>
          )}
          {!waSame && (<label className="block">
            <span className="text-[11px] font-bold text-tm-navy">WhatsApp number</span>
            <input
              type="tel"
              inputMode="tel"
              value={formData.whatsapp}
              onChange={(e) => { setWaSameChoice(false); setFormData({ ...formData, whatsapp: e.target.value }) }}
              placeholder="0300 1234567"
              className="mt-1 w-full rounded-xl border border-gray-200 bg-tm-bg p-3 text-xs font-medium"
            />
            {formData.whatsapp.trim() && !normalisePkMobile(formData.whatsapp) && (
              <span className="mt-1 block text-[11px] font-bold text-tm-red">Enter a valid Pakistani mobile number.</span>
            )}
          </label>)}
          <SaveBar onSave={saveDetails} onSaved={() => collapse('details')}
            items={[
              { en: 'Type your name as on your CNIC', ur: 'اپنا پورا نام لکھیں', done: formData.fullName.trim().length >= 2 },
              { en: 'Add your WhatsApp number', ur: 'اپنا واٹس ایپ نمبر شامل کریں', done: !!whatsappToSave(waSame, { phoneVerified, phone: phoneNumber }, formData.whatsapp) },
            ]} />
        </div>
      ),
    },
    {
      // Home address (PR-07, owner 18 Nov 2026): private; the address read from
      // the CNIC back waits here for the tutor's Confirm or Edit.
      key: 'homeAddress',
      status: 'neutral',
      icon: <Home size={20} aria-hidden />,
      body: <HomeAddressCard />,
    },
    {
      // "Send me updates on WhatsApp" (PR-06, owner 18 Nov 2026), default on.
      key: 'whatsappUpdates',
      status: 'neutral',
      icon: <MessageCircle size={20} aria-hidden />,
      body: <WhatsAppUpdatesCard />,
    },
    {
      key: 'password',
      status: 'neutral',
      icon: <Lock size={20} aria-hidden />,
      // The shared card (owner, 8 Oct 2026): it asks for the CURRENT password,
      // which the project requires to set a new one.
      body: <ChangePasswordCard />,
    },
  ];

  // PR-16: Pause and Delete in their own "Danger zone" at the bottom, red text;
  // the cards (and their confirmations) are unchanged.
  const dangerCards: CardDesc[] = [
    {
      // "Pause my account" (owner, 8 Oct 2026) — beside Change password.
      key: 'pause',
      status: 'neutral',
      icon: <PauseCircle size={20} aria-hidden />,
      body: <PauseAccountCard />,
    },
    {
      // "Delete my account" (owner, 27 Oct 2026) — after Pause.
      key: 'delete',
      status: 'neutral',
      icon: <Trash2 size={20} aria-hidden />,
      body: <DeleteAccountCard />,
    },
  ];

  // Step counts from the shared rule once it has loaded: only cards that hold a
  // required item count (email and certifications are optional).
  // PR-16: every row shown counts once (lib/profileRequired groupStepCount).
  const missingKeys = completionInfo ? completionInfo.missing.map((m) => m.key) : null;
  const step1Count = groupStepCount(step1Cards, missingKeys);
  const step2Count = groupStepCount(step2Cards, missingKeys);

  // forceOpen: the expanded tile always shows its form (never the collapsed
  // summary). onClose renders the × that collapses it without saving (PR77).
  const renderCard = (c: CardDesc, forceOpen = false, onClose?: () => void) => (
    <StatusCard
      key={c.key}
      cardKey={c.key}
      status={c.status}
      reason={c.reason}
      bare={c.bare}
      summary={c.collapsible ? c.summary : undefined}
      open={c.collapsible ? forceOpen || editing.has(c.key) : true}
      onEdit={c.collapsible && !c.locked ? () => openEdit(c.key) : undefined}
      onClose={onClose}
      locked={c.locked}
      lockedValue={c.lockedValue}
      lockedNote={c.lockedNote}
      approvedLock={c.approvedLock}
      english
    >
      {c.body}
    </StatusCard>
  );

  // PR-16 (owner): a compact list — icon · label · status · chevron. Tapping a
  // row opens its form right under it; only one is open at a time; Save or the
  // × closes it. A LOCKED row (Mobile, CNIC, Email once set) opens the support
  // line with a WhatsApp button instead of a form.
  const lockedValueOf = (key: string): string | null =>
    key === 'mobile' ? maskPhoneDisplay(phoneNumber) : key === 'cnic' ? maskCnic(identity?.cnicNumber ?? null) : key === 'email' ? maskEmailDisplay(realEmail) : null;
  const lockPanel = (c: CardDesc) => (
    <div data-locked-panel={c.key} className="space-y-2 bg-tm-bg px-3 pb-3 pt-1">
      {lockedValueOf(c.key) && (
        <p className="flex items-center gap-1.5 text-xs font-bold text-tm-navy">
          <Lock aria-hidden size={13} className="shrink-0" />
          <span dir="ltr">{lockedValueOf(c.key)}</span>
        </p>
      )}
      <p className="text-[11px] font-semibold text-gray-700">{EDIT_PROFILE_LOCK_LINE}</p>
      <a
        href={memberLockWhatsappHref(c.key as MemberLockField)}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-tm-green-deep/30 bg-white px-3 text-xs font-bold text-tm-green-deep"
      >
        <MessageCircle aria-hidden size={14} /> WhatsApp {SUPPORT_WHATSAPP_DISPLAY}
      </a>
    </div>
  );
  const renderList = (list: CardDesc[], danger = false) => (
    <ul className={`divide-y overflow-hidden rounded-2xl border bg-white ${danger ? 'divide-tm-red/15 border-tm-red/30' : 'divide-gray-100 border-gray-200'}`}>
      {list.map((c) => {
        const open = openCard === c.key;
        return (
          <li key={c.key} ref={open ? openTileRef : undefined} className="scroll-mt-4">
            <SettingsRow
              cardKey={c.key}
              status={c.status}
              icon={c.icon}
              locked={!!c.locked}
              danger={danger}
              open={open}
              onClick={() => (open ? collapse(c.key) : setOpenCard(c.key))}
            />
            {open && (c.locked ? lockPanel(c) : <div className="px-2 pb-2">{renderCard(c, true, () => collapse(c.key))}</div>)}
          </li>
        );
      })}
    </ul>
  );

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 space-y-6 px-4 py-6 font-sans text-slate-700 sm:px-6">
      {/* PR-16: Home › Dashboard › Edit Profile (was "Back to Tutor dashboard"). */}
      <Breadcrumbs items={[{ label: 'Dashboard', href: '/tutor/dashboard' }, { label: 'Edit Profile' }]} />
      <h1 className="text-lg font-black text-tm-navy">Edit Profile</h1>

      {/* The one completion line (owner, 4 Nov 2026): each button opens its card here. */}
      {completionInfo && (
        <CompletionLine percent={completionInfo.percent} missing={completionInfo.missing} onOpen={(card) => setOpenCard(card)} />
      )}

      {/* PR76 §D.1: every section is a two-column grid of equal square tiles.
          Tapping a tile expands it in place to its full-width form; Save (or
          tapping the tile again) shrinks it back. */}
      {/* Step 1 — required. */}
      <section className="space-y-3">
        <StepHeader section="step1" done={step1Count.done} total={step1Count.total} english />
        {renderList(step1Cards)}
      </section>

      {/* Step 2 — optional. */}
      <section className="space-y-3">
        <StepHeader section="step2" done={step2Count.done} total={step2Count.total} english />
        {renderList(step2Cards)}
      </section>

      {/* Account — name, WhatsApp, address, updates and password. */}
      <section className="space-y-3">
        <StepHeader section="account" english />
        {renderList(accountCards)}
      </section>

      {/* PR-16: Danger zone — Pause and Delete, red, at the very bottom. */}
      <section aria-labelledby="danger-zone" className="space-y-3">
        <h2 id="danger-zone" className="pt-1 text-base font-black text-tm-red">Danger zone</h2>
        {renderList(dangerCards, true)}
      </section>
    </main>
  );
}

// A card descriptor: its key (into the copy table), its computed status, an
// optional reject reason and icon, whether the body is already a self-contained
// card (bare), and the form body the page owns.
type CardDesc = {
  key: string;
  status: CardStatus;
  reason?: string | null;
  bare?: boolean;
  /** PR63 §C2: this card collapses to a summary + Edit once it has a value. */
  collapsible?: boolean;
  /** The collapsed plain-text value; empty means the form stays open. */
  summary?: string;
  /** PR72 §E: the field is locked — read-only, lock icon, no Edit. */
  locked?: boolean;
  lockedValue?: string | null;
  lockedNote?: React.ReactNode;
  /** An approved document whose card body stays usable (the profile picture). */
  approvedLock?: boolean;
  icon: React.ReactNode;
  body: React.ReactNode;
};

// One Save button per card (PR 3b §2.6): saves that card only, shows "Saved." or
// the error inline. onSave throws to signal a failure.
function SaveBar({
  onSave,
  onSaved,
  label = 'Save',
  items,
}: {
  onSave: () => Promise<void>;
  /** Called after a successful save — used to collapse the card (PR63 §C2). */
  onSaved?: () => void;
  label?: string;
  /** PR80: the self-explaining required parts. When given, they render as a
   *  numbered checklist above and a "what's missing / ready" line below, and the
   *  Save button is disabled until every required part is done. Omitted → no gate
   *  (single-obvious-action cards keep the plain bar). */
  items?: ChecklistItem[];
}) {
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [msg, setMsg] = useState('');
  const ready = !items || checklistReady(items);
  const run = async () => {
    setState('saving');
    setMsg('');
    try {
      await onSave();
      setState('saved');
      onSaved?.();
      setTimeout(() => setState((s) => (s === 'saved' ? 'idle' : s)), 3000);
    } catch (e) {
      setState('error');
      setMsg(e instanceof Error ? e.message : 'Could not save.');
    }
  };
  return (
    <div className="space-y-2 pt-1">
      {items && items.length > 0 && <FormChecklist items={items} english />}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={run}
          disabled={state === 'saving' || !ready}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-tm-red px-5 text-xs font-extrabold text-white transition-colors hover:bg-tm-red-hover disabled:opacity-60"
        >
          <Save aria-hidden size={14} /> {state === 'saving' ? 'Saving…' : label}
        </button>
        {state === 'saved' && (
          <p className="rounded-xl border border-tm-green-deep/30 bg-tm-tint-green px-3 py-2 text-[11px] font-bold text-tm-green-deep">
            Saved.
          </p>
        )}
        {state === 'error' && (
          <p role="alert" className="rounded-xl border border-tm-red/30 bg-tm-tint-red px-3 py-2 text-[11px] whitespace-pre-line font-bold text-tm-red">
            {msg}
          </p>
        )}
      </div>
      {items && items.length > 0 && <ChecklistStatus items={items} english />}
    </div>
  );
}
