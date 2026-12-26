import { useCallback, useEffect, useRef, useState } from "react";
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, Image, Alert, ActivityIndicator, Linking, Modal, Pressable, TextInput, KeyboardAvoidingView, Platform } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter, useLocalSearchParams } from "expo-router";
import * as ImagePicker from "expo-image-picker";
import { useFocusEffect } from "expo-router";
import { AuthAPI } from "../../services/auth";
import { DriversAPI } from "../../services/drivers";
import { DriverDocsAPI } from "../../services/driverDocs";
import { MessagesAPI } from "../../services/messages";
import { supabase } from "../../services/supabase";
import { useStrings, setLang } from "../../hooks/useStrings";
import { MyReviewsCard } from "../../components/DriverReviewsCard";
import { useAppUpdate } from "../../hooks/useAppUpdate";
import { openStoreListing } from "../../utils/appStore";
import HowToUse from "../../components/HowToUse";
import { clearMyAvatarCache } from "../../hooks/useMyAvatar";
import Constants from "expo-constants";
import { Colors } from "../../constants/colors";
import { Driver, Vehicle } from "../../constants/types";
import { Lang } from "../../constants/i18n";
import { getVehicleImageUrl } from "../../utils/vehicleImage";
import { VEHICLE_TYPES } from "../../constants/vehicles";
import BottomNav from "../../components/BottomNav";
import VerifiedBadge from "../../components/VerifiedBadge";
import ThemePicker from "../../components/ThemePicker";
import { ReviewsAPI, Review } from "../../services/reviews";
import { ScrollText, Star, Landmark } from "lucide-react-native";
import { ArrowLeft, CircleUserRound, ListOrdered, MessageSquare, Wrench, Users, Clock, Pencil, Gift, Map, Inbox, BookOpen, ArrowLeftRight, Wallet, FileCheck, Navigation, Dices } from "lucide-react-native";

export default function ProfileScreen() {
  const router      = useRouter();
  const { t, lang } = useStrings();
  // « Équipe » is for the principal admin only (2026-12-08); the server refuses anyone else anyway.
  const [isLead, setIsLead] = useState(false);
  useFocusEffect(useCallback(() => { supabase.rpc("loadq_sheet_is_lead").then(({ data }) => setIsLead(data === true)); }, []));
  const update = useAppUpdate();
  const [showHowTo, setShowHowTo] = useState(false);
  const [driver,    setDriver]    = useState<Driver|null>(null);
  const [vehicles,  setVehicles]  = useState<Vehicle[]>([]);
  const [authEmail, setAuthEmail] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [unread,    setUnread]    = useState<number>(0);
  const [reviews,   setReviews]   = useState<Review[]>([]);
  // A "new rating" notification opens the profile scrolled to the ratings (2026-12-20).
  const { focus } = useLocalSearchParams<{ focus?: string }>();
  const scrollRef = useRef<ScrollView>(null);
  const [reviewsY, setReviewsY] = useState<number | null>(null);
  useEffect(() => {
    if (focus === "reviews" && reviewsY != null) setTimeout(() => scrollRef.current?.scrollTo({ y: Math.max(0, reviewsY - 12), animated: true }), 250);
  }, [focus, reviewsY]);
  const [interacOpen, setInteracOpen] = useState(false);
  const [iEmail,    setIEmail]    = useState("");
  const [iPhone,    setIPhone]    = useState("");
  const [iBusy,     setIBusy]     = useState(false);

  const openInterac = () => { setIEmail(driver?.interac_email ?? ""); setIPhone(driver?.interac_phone ?? ""); setInteracOpen(true); };
  const saveInterac = async () => {
    setIBusy(true);
    await DriversAPI.createOrUpdate({ interac_email: iEmail.trim() || null, interac_phone: iPhone.trim() || null } as Partial<Driver>);
    const fresh = await DriversAPI.getMe();
    setIBusy(false);
    if (fresh) setDriver(fresh);
    setInteracOpen(false);
  };

  useEffect(() => {
    DriversAPI.getMe().then((d) => { setDriver(d); if (d?.id) ReviewsAPI.forUser(d.id, "driver").then(setReviews); });
    DriversAPI.getVehicles().then(setVehicles);
    supabase.auth.getUser().then(({ data }) => setAuthEmail(data.user?.email ?? null));
  }, []);

  // True document-verification state (all 3 docs approved), independent of the
  // legacy drivers.verified flag — so existing accounts still see the prompt.
  const [docsVerified, setDocsVerified] = useState<boolean | null>(null);
  const [docsApproved, setDocsApproved] = useState(0);
  useFocusEffect(useCallback(() => {
    MessagesAPI.unreadCount().then(setUnread);
    DriverDocsAPI.getMine()
      .then(({ docs, verified }) => { setDocsVerified(verified); setDocsApproved(docs.filter((d) => d.status === "approved").length); })
      .catch(() => {});
  }, []));

  const handleSignOut = async () => {
    await AuthAPI.signOut();
    router.replace("/(auth)/language");
  };

  const handleDeleteAccount = () => {
    Alert.alert(
      t.deleteAccount,
      t.deleteAccountDriverBody,
      [
        { text: t.cancel, style: "cancel" },
        { text: t.deleteForever, style: "destructive", onPress: async () => {
          const { error } = await supabase.rpc("delete_my_account");
          if (error) { Alert.alert(t.couldNotDelete, error.message); return; }
          await AuthAPI.signOut();
          router.replace("/(auth)/language");
        }},
      ],
    );
  };

  const handlePickAvatar = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(t.permissionNeeded, t.photoPermissionBody);
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.7,
    });
    if (result.canceled || !result.assets?.[0]?.uri) return;
    setUploading(true);
    const { url, error } = await DriversAPI.uploadAvatar(result.assets[0].uri);
    setUploading(false);
    if (error) { Alert.alert(t.error, error); return; }
    if (url) {
      setDriver(d => d ? { ...d, avatar_url: url } : d);
      clearMyAvatarCache();
    }
  };

  const shortId = driver?.id ? `#${driver.id.slice(0, 8).toUpperCase()}` : "—";
  const emailDisplay = driver?.email || authEmail || "—";
  const phoneDisplay = driver?.phone || "—";

  const subColor = driver?.subscription_status === "active"   ? Colors.accent
    : driver?.subscription_status === "trialing"  ? Colors.blue
    : driver?.subscription_status === "grace"     ? Colors.yellow
    : Colors.red;

  const subLabel = driver?.subscription_status === "trialing" ? t.subTrialing
    : driver?.subscription_status === "active"    ? t.subActive
    : driver?.subscription_status === "grace"     ? t.subGrace
    : t.subExpired;

  return (
    <SafeAreaView style={s.container} edges={["left", "right"]}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => router.replace("/(app)/zone-select")}>
          <ArrowLeft size={20} color={Colors.t2} strokeWidth={2} />
        </TouchableOpacity>
        <Text style={s.title}>{t.profile}</Text>
        <View style={{ width:24 }} />
      </View>

      <ScrollView ref={scrollRef} contentContainerStyle={s.inner}>
        {update.available && (
          <TouchableOpacity style={s.updateRow} onPress={update.openStore} activeOpacity={0.85}>
            <View style={s.updateBadge}><Text style={s.updateBadgeTxt}>{update.behind}</Text></View>
            <View style={{ flex: 1 }}>
              <Text style={s.updateTitle}>{t.updateTitle}</Text>
              <Text style={s.updateSub}>{t("updateSub", { v: update.latest ?? "" })}</Text>
            </View>
            <Text style={s.updateCta}>{t.updateNow}</Text>
          </TouchableOpacity>
        )}
        {/* Avatar */}
        <View style={s.avatar}>
          <TouchableOpacity onPress={handlePickAvatar} disabled={uploading} activeOpacity={0.8}>
            <View style={s.avatarCircle}>
              {driver?.avatar_url ? (
                <Image source={{ uri: driver.avatar_url }} style={s.avatarImg} />
              ) : (
                <CircleUserRound size={40} color={Colors.t1} strokeWidth={2} />
              )}
              <View style={s.avatarEditBadge}>
                {uploading
                  ? <ActivityIndicator size="small" color={Colors.accentText} />
                  : <Pencil size={14} color={Colors.accentText} strokeWidth={2} />}
              </View>
            </View>
          </TouchableOpacity>
          <View style={s.nameRow}>
            <Text style={s.name}>{driver?.full_name || t.driverLabel}</Text>
            {driver?.verified && <VerifiedBadge size={20} />}
          </View>
          <TouchableOpacity onPress={handlePickAvatar} disabled={uploading}>
            <Text style={s.avatarHint}>
              {uploading ? t.loading : (driver?.avatar_url ? t.changePhoto : t.addPhoto)}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Identity */}
        <View style={s.card}>
          <View style={s.identRow}>
            <Text style={s.identKey}>{t.emailAddress}</Text>
            <Text style={s.identVal} numberOfLines={1}>{emailDisplay}</Text>
          </View>
          <View style={s.identRow}>
            <Text style={s.identKey}>{t.phoneNumber}</Text>
            <Text style={s.identVal} numberOfLines={1}>{phoneDisplay}</Text>
          </View>
          <View style={[s.identRow, { borderBottomWidth: 0 }]}>
            <Text style={s.identKey}>{t.driverId}</Text>
            <Text style={s.identVal} numberOfLines={1}>{shortId}</Text>
          </View>
        </View>

        {/* Subscription */}
        <View style={s.card}>
          <View style={s.cardRow}>
            <Text style={s.cardTitle}>{t.subscriptionTitle}</Text>
            <View style={[s.badge, { backgroundColor:subColor+"20", borderColor:subColor+"40" }]}>
              <Text style={[s.badgeText, { color:subColor }]}>{subLabel}</Text>
            </View>
          </View>
          <Text style={s.cardSub}>{driver?.subscription_plan === "annual" ? t.annual : t.monthly} {t.planSuffix}</Text>
          {driver?.subscription_ends_at && (
            <Text style={s.cardNote}>{t.renewsOn} {new Date(driver.subscription_ends_at).toLocaleDateString()}</Text>
          )}
        </View>

        {/* Verification — DL, insurance, registration. Uses real document status
            (not the legacy verified flag) so existing accounts still get prompted. */}
        <TouchableOpacity style={[s.card, !docsVerified && { borderColor: Colors.accent, borderWidth: 1 }]} onPress={() => router.push("/(app)/verification" as any)} activeOpacity={0.85}>
          <View style={s.cardRow}>
            <Text style={s.cardTitle}>{t.verifOpenTitle}</Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              {docsVerified ? (
                <><VerifiedBadge size={16} /><Text style={[s.badgeText, { color: Colors.green, fontSize: 12 }]}>{t.verifVerified}</Text></>
              ) : (
                <View style={[s.badge, { backgroundColor: Colors.accent + "20", borderColor: Colors.accent + "50" }]}>
                  <Text style={[s.badgeText, { color: Colors.accent }]}>{docsApproved > 0 ? `${docsApproved}/3` : t.verifActionNeeded}</Text>
                </View>
              )}
              <Text style={{ color: Colors.t3, fontSize: 20, marginTop: -2 }}>›</Text>
            </View>
          </View>
          <Text style={s.cardSub}>{docsVerified ? t.verifOpenSub : t.verifUploadSub}</Text>
        </TouchableOpacity>

        {/* Mes avis — what clients said about me (2026-12-10); no client names */}
        <View onLayout={(e) => setReviewsY(e.nativeEvent.layout.y)}><MyReviewsCard fr={lang === "fr"} /></View>

        {/* Interac — where passengers e-Transfer the fare */}
        <View style={[s.card, !(driver?.interac_email || driver?.interac_phone) && { borderColor: Colors.accent, borderWidth: 1 }]}>
          <View style={s.cardRow}>
            <Text style={s.cardTitle}>{t.interacTitle}</Text>
            <TouchableOpacity onPress={openInterac} hitSlop={8}><Pencil size={15} color={Colors.accent} strokeWidth={2} /></TouchableOpacity>
          </View>
          {(driver?.interac_email || driver?.interac_phone) ? (
            <>
              {!!driver?.interac_email && <Text style={s.cardSub}>{driver.interac_email}</Text>}
              {!!driver?.interac_phone && <Text style={s.cardSub}>{driver.interac_phone}</Text>}
              <Text style={s.cardNote}>{t.interacNote}</Text>
            </>
          ) : (
            <TouchableOpacity onPress={openInterac} activeOpacity={0.85}>
              <Text style={[s.cardSub, { color: Colors.accent, fontWeight: "700" }]}>{t.interacPrompt}</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Vehicles */}
        <Text style={s.sectionLabel}>{t.myVehicles.toUpperCase()}</Text>
        {vehicles.length === 0 ? (
          <View style={s.emptyVehicle}>
            <Text style={s.emptyText}>{t.noVehiclesYet}</Text>
            <TouchableOpacity style={s.addBtn} onPress={() => router.push("/(auth)/vehicle-setup")}>
              <Text style={s.addBtnText}>+ {t.addVehicle}</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            {vehicles.map(v => (
              <View key={v.id} style={[s.vehicleCard, v.is_active && s.vehicleCardActive]}>
                <Image
                  source={{ uri: getVehicleImageUrl(v.make, v.model, v.year, "side", v.color || undefined) }}
                  style={s.vehicleImg}
                  resizeMode="contain"
                />
                <View style={s.vehicleInfo}>
                  <View style={s.vehicleRow}>
                    <Text style={s.vehicleName}>{v.year} {v.make} {v.model}</Text>
                    {v.is_active && <View style={s.activeDot}><Text style={s.activeDotText}>{t.activeBadge}</Text></View>}
                  </View>
                  <Text style={s.vehiclePlate}>{v.plate}{v.color ? ` · ${v.color}` : ""}</Text>
                  <View style={s.vehicleMeta}>
                    <Text style={s.vehicleType}>{VEHICLE_TYPES[v.type]?.label || v.type}</Text>
                    <Text style={s.vehicleSeats}>· {v.seats} {t.seats}</Text>
                  </View>
                </View>
              </View>
            ))}
            <TouchableOpacity style={s.addBtn} onPress={() => router.push("/(auth)/vehicle-setup")}>
              <Text style={s.addBtnText}>+ {t.addVehicle}</Text>
            </TouchableOpacity>
          </>
        )}

        {reviews.length > 0 && (
          <>
            <Text style={s.sectionLabel}>{lang === "fr" ? "AVIS DES PASSAGERS" : "REVIEWS FROM RIDERS"}</Text>
            {reviews.slice(0, 8).map((rv, i) => (
              <View key={i} style={{ backgroundColor: Colors.card, borderWidth: 1, borderColor: Colors.border, borderRadius: 12, padding: 12, marginBottom: 8 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Text style={{ color: Colors.t1, fontWeight: "800", fontSize: 12.5, flex: 1 }}>{rv.rater ?? "Rider"}</Text>
                  <Star size={12} color={Colors.yellow} fill={Colors.yellow} /><Text style={{ color: Colors.yellow, fontWeight: "800", fontSize: 12 }}>{rv.stars}</Text>
                </View>
                {!!rv.text && <Text style={{ color: Colors.t2, fontSize: 12.5, marginTop: 5, lineHeight: 17 }}>"{rv.text}"</Text>}
                {!!(rv.tags && rv.tags.length) && <Text style={{ color: Colors.t3, fontSize: 11, marginTop: 5 }}>{rv.tags.join(" · ")}</Text>}
              </View>
            ))}
          </>
        )}

        {/* Language */}
        <Text style={s.sectionLabel}>{t.language.toUpperCase()}</Text>
        <View style={s.langRow}>
          {(["en","fr"] as Lang[]).map(l => (
            <TouchableOpacity key={l} style={[s.langBtn, lang===l && s.langBtnActive]} onPress={() => setLang(l)}>
              <Text style={[s.langBtnText, lang===l && { color:Colors.accent }]}>
                {l === "en" ? "🇨🇦 English" : "🇫🇷 Français"}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={{ marginTop: 18, marginBottom: 16 }}><ThemePicker /></View>

        <TouchableOpacity style={s.historyBtn} onPress={() => router.push("/(app)/rules" as any)} activeOpacity={0.85}>
          <View style={{ flexDirection:"row", alignItems:"center", gap:6 }}>
            <ScrollText size={16} color={Colors.t1} strokeWidth={2} />
            <Text style={s.historyBtnText}>{lang === "fr" ? "Règlement" : "Rules"}</Text>
          </View>
        </TouchableOpacity>

        <TouchableOpacity style={s.historyBtn} onPress={() => router.push("/(app)/licensing" as any)} activeOpacity={0.85}>
          <View style={{ flexDirection:"row", alignItems:"center", gap:6 }}>
            <Landmark size={16} color={Colors.t1} strokeWidth={2} />
            <Text style={s.historyBtnText}>{lang === "fr" ? "Permis et lois" : "Licensing"}</Text>
          </View>
        </TouchableOpacity>

        <TouchableOpacity style={s.historyBtn} onPress={() => router.push("/(app)/loading-history")} activeOpacity={0.85}>
          <View style={{ flexDirection:"row", alignItems:"center", gap:6 }}>
            <ListOrdered size={16} color={Colors.t1} strokeWidth={2} />
            <Text style={s.historyBtnText}>{t.loadingHistoryLabel}</Text>
          </View>
        </TouchableOpacity>

        <TouchableOpacity style={s.historyBtn} onPress={() => router.push("/(app)/referral")} activeOpacity={0.85}>
          <View style={{ flexDirection:"row", alignItems:"center", gap:6 }}>
            <Gift size={16} color={Colors.t1} strokeWidth={2} />
            <Text style={s.historyBtnText}>{t.referAndEarn}</Text>
          </View>
        </TouchableOpacity>

        <TouchableOpacity style={s.historyBtn} onPress={() => router.push("/(app)/feeder" as any)} activeOpacity={0.85}>
          <View style={{ flexDirection:"row", alignItems:"center", gap:6 }}>
            <Navigation size={16} color={Colors.t1} strokeWidth={2} />
            <Text style={s.historyBtnText}>{t.feederTitle}</Text>
          </View>
        </TouchableOpacity>

        <TouchableOpacity style={s.historyBtn} onPress={() => router.push("/(app)/courier-earnings" as any)} activeOpacity={0.85}>
          <View style={{ flexDirection:"row", alignItems:"center", gap:6 }}>
            <Wallet size={16} color={Colors.t1} strokeWidth={2} />
            <Text style={s.historyBtnText}>{t.payTitle}</Text>
          </View>
        </TouchableOpacity>

        <TouchableOpacity style={s.historyBtn} onPress={() => router.push("/(app)/messages" as any)} activeOpacity={0.85}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <MessageSquare size={16} color={Colors.t1} strokeWidth={2} />
            <Text style={s.historyBtnText}>{t.messagesLabel}</Text>
            {unread > 0 && (
              <View style={s.unreadBadge}>
                <Text style={s.unreadBadgeText}>{unread > 99 ? "99+" : unread}</Text>
              </View>
            )}
          </View>
        </TouchableOpacity>

        {driver?.is_admin && (
          <>
            <TouchableOpacity style={s.adminBtn} onPress={() => router.push("/(app)/admin-zones")} activeOpacity={0.85}>
              <View style={{ flexDirection:"row", alignItems:"center", gap:6 }}>
                <Wrench size={16} color={Colors.accent} strokeWidth={2} />
                <Text style={s.adminBtnText}>{t.adminZones}</Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity style={s.adminBtn} onPress={() => router.push("/(app)/admin-destinations")} activeOpacity={0.85}>
              <View style={{ flexDirection:"row", alignItems:"center", gap:6 }}>
                <Map size={16} color={Colors.accent} strokeWidth={2} />
                <Text style={s.adminBtnText}>{t.adminDestinations}</Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity style={s.adminBtn} onPress={() => router.push("/(app)/admin-verify")} activeOpacity={0.85}>
              <View style={{ flexDirection:"row", alignItems:"center", gap:6 }}>
                <Users size={16} color={Colors.accent} strokeWidth={2} />
                <Text style={s.adminBtnText}>{t.adminUsers}</Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity style={s.adminBtn} onPress={() => router.push("/(app)/admin-relocate" as any)} activeOpacity={0.85}>
              <View style={{ flexDirection:"row", alignItems:"center", gap:6 }}>
                <ArrowLeftRight size={16} color={Colors.accent} strokeWidth={2} />
                <Text style={s.adminBtnText}>{t.arTitle}</Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity style={s.adminBtn} onPress={() => router.push("/(app)/admin-inbox" as any)} activeOpacity={0.85}>
              <View style={{ flexDirection:"row", alignItems:"center", gap:6 }}>
                <Inbox size={16} color={Colors.accent} strokeWidth={2} />
                <Text style={s.adminBtnText}>{t.adminInbox}</Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity style={s.adminBtn} onPress={() => router.push("/(app)/admin-queue-hours" as any)} activeOpacity={0.85}>
              <View style={{ flexDirection:"row", alignItems:"center", gap:6 }}>
                <Clock size={16} color={Colors.accent} strokeWidth={2} />
                <Text style={s.adminBtnText}>{t.adminQueueHours}</Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity style={s.adminBtn} onPress={() => router.push("/(app)/admin-docs" as any)} activeOpacity={0.85}>
              <View style={{ flexDirection:"row", alignItems:"center", gap:6 }}>
                <FileCheck size={16} color={Colors.accent} strokeWidth={2} />
                <Text style={s.adminBtnText}>{t.adminDocs}</Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity style={s.adminBtn} onPress={() => router.push("/(app)/admin-payments" as any)} activeOpacity={0.85}>
              <View style={{ flexDirection:"row", alignItems:"center", gap:6 }}>
                <Wallet size={16} color={Colors.accent} strokeWidth={2} />
                <Text style={s.adminBtnText}>{lang === "fr" ? "Paiements" : "Payments"}</Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity style={s.adminBtn} onPress={() => router.push("/(app)/admin-reviews" as any)} activeOpacity={0.85}>
              <View style={{ flexDirection:"row", alignItems:"center", gap:6 }}>
                <Text style={{ color: "#F5A623", fontSize: 15 }}>★</Text>
                <Text style={s.adminBtnText}>{lang === "fr" ? "Avis des clients" : "Client reviews"}</Text>
              </View>
            </TouchableOpacity>
            {isLead && (
              <TouchableOpacity style={s.adminBtn} onPress={() => router.push("/(app)/admin-team" as any)} activeOpacity={0.85}>
                <View style={{ flexDirection:"row", alignItems:"center", gap:6 }}>
                  <Users size={16} color={Colors.accent} strokeWidth={2} />
                  <Text style={s.adminBtnText}>{lang === "fr" ? "Équipe — qui a travaillé" : "Team — who worked"}</Text>
                </View>
              </TouchableOpacity>)}
            <TouchableOpacity style={s.adminBtn} onPress={() => router.push("/(app)/admin-raffle" as any)} activeOpacity={0.85}>
              <View style={{ flexDirection:"row", alignItems:"center", gap:6 }}>
                <Dices size={16} color={Colors.accent} strokeWidth={2} />
                <Text style={s.adminBtnText}>{t.raffleAdminTitle}</Text>
              </View>
            </TouchableOpacity>
          </>
        )}

        <TouchableOpacity style={s.deleteAccountBtn} onPress={handleDeleteAccount}>
          <Text style={s.deleteAccountText}>{t.deleteAccountAction}</Text>
        </TouchableOpacity>

        <TouchableOpacity onPress={() => setShowHowTo(true)} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: Colors.card, borderWidth: 0.5, borderColor: Colors.border, borderRadius: 12, padding: 15, marginTop: 8 }} activeOpacity={0.85}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <BookOpen size={16} color={Colors.t1} strokeWidth={2} />
            <Text style={{ color: Colors.t1, fontSize: 14.5, fontWeight: "700" }}>{lang === "fr" ? "Comment utiliser l'application" : "How to use the app"}</Text>
          </View>
          <Text style={{ color: Colors.accent, fontSize: 18, fontWeight: "700" }}>›</Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => Linking.openURL(lang === "fr" ? "https://loadq.ca/fr/privacy" : "https://loadq.ca/privacy")}
          style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: Colors.card, borderWidth: 0.5, borderColor: Colors.border, borderRadius: 12, padding: 15, marginTop: 8 }}
          activeOpacity={0.85}
        >
          <Text style={{ color: Colors.t1, fontSize: 14.5, fontWeight: "700" }}>
            {lang === "fr" ? "Politique de confidentialité" : "Privacy policy"}
          </Text>
          <Text style={{ color: Colors.accent, fontSize: 18, fontWeight: "700" }}>›</Text>
        </TouchableOpacity>

        <View style={{ alignItems: "center", marginTop: 20 }}>
          <Text style={{ color: Colors.t3, fontSize: 11.5, textAlign: "center" }}>{t.ownedBy}</Text>
          <TouchableOpacity onPress={() => Linking.openURL("https://www.concordexpress.ca").catch(() => {})}>
            <Text style={{ color: Colors.accent, fontSize: 11.5, fontWeight: "600", marginTop: 2 }}>www.concordexpress.ca</Text>
          </TouchableOpacity>
          <Text style={{ color: Colors.t3, fontSize: 11, marginTop: 8 }}>v{Constants.expoConfig?.version ?? "—"}</Text>
          <TouchableOpacity onPress={() => openStoreListing()} style={{ marginTop: 8, borderWidth: 1, borderColor: Colors.accent, borderRadius: 9, paddingHorizontal: 16, paddingVertical: 7 }}>
            <Text style={{ color: Colors.accent, fontSize: 12.5, fontWeight: "700" }}>{lang === "fr" ? "Mettre à jour l'application" : "Update the app"}</Text>
          </TouchableOpacity>
        </View>

        {/* Last thing on the screen, as on the passenger profile — the one row nobody
            should reach by mistake while scanning. */}
        <TouchableOpacity style={[s.signOutBtn, { marginTop: 26 }]} onPress={handleSignOut}>
          <Text style={s.signOutText}>{t.signOut}</Text>
        </TouchableOpacity>
      </ScrollView>

      {/* Interac editor */}
      <Modal visible={interacOpen} transparent animationType="slide" onRequestClose={() => setInteracOpen(false)}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
          <Pressable style={s.mOverlay} onPress={() => !iBusy && setInteracOpen(false)} />
          <View style={s.mSheet}>
            {/* Two fields and a Save button: nothing scrolled and the sheet had no height cap, so
                on a short screen Save sat under the keyboard. The cap is what makes the scroll
                real — an unbounded ScrollView just measures to its content. */}
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}
                        contentContainerStyle={{ paddingBottom: 4 }}>
            <View style={s.mGrip} />
            <Text style={s.mTitle}>{t.interacTitle}</Text>
            <Text style={s.mSub}>{t.interacModalSub}</Text>
            <Text style={s.mLabel}>{t.interacEmailLabel}</Text>
            <TextInput style={s.mInput} value={iEmail} onChangeText={setIEmail} autoCapitalize="none" keyboardType="email-address" placeholder="you@email.com" placeholderTextColor={Colors.t3} />
            <Text style={s.mLabel}>{t.interacPhoneLabel}</Text>
            <TextInput style={s.mInput} value={iPhone} onChangeText={setIPhone} keyboardType="phone-pad" placeholder="+1 613 555 0192" placeholderTextColor={Colors.t3} />
            <TouchableOpacity style={[s.mSave, iBusy && { opacity: 0.6 }]} disabled={iBusy} onPress={saveInterac} activeOpacity={0.85}>
              <Text style={s.mSaveTxt}>{iBusy ? "…" : t.save}</Text>
            </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <HowToUse visible={showHowTo} onClose={() => setShowHowTo(false)} role="driver" />
      <BottomNav />
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  mOverlay:          { flex:1, backgroundColor:"rgba(0,0,0,0.55)" },
  mSheet:            { maxHeight:"82%", backgroundColor:Colors.surface, borderTopLeftRadius:20, borderTopRightRadius:20, borderTopWidth:1, borderColor:Colors.border, padding:18, paddingBottom:28 },
  mGrip:             { width:36, height:4, borderRadius:3, backgroundColor:Colors.border, alignSelf:"center", marginBottom:12 },
  mTitle:            { color:Colors.t1, fontSize:17, fontWeight:"800" },
  mSub:              { color:Colors.t3, fontSize:12.5, marginTop:4, marginBottom:12, lineHeight:17 },
  mLabel:            { color:Colors.t3, fontSize:10, fontWeight:"800", letterSpacing:0.8, textTransform:"uppercase", marginBottom:6, marginTop:6 },
  mInput:            { backgroundColor:Colors.card, borderWidth:1, borderColor:Colors.border, borderRadius:11, padding:12, color:Colors.t1, fontSize:15, marginBottom:8 },
  mSave:             { backgroundColor:Colors.accent, borderRadius:12, paddingVertical:13, alignItems:"center", marginTop:12 },
  mSaveTxt:          { color:Colors.accentText, fontWeight:"800", fontSize:14.5 },
  container:         { flex:1, backgroundColor:Colors.bg },
  header:            { flexDirection:"row", alignItems:"center", justifyContent:"space-between", padding:16 },
  back:              { fontSize:20, color:Colors.t2 },
  title:             { fontSize:17, fontWeight:"700", color:Colors.t1 },
  inner:             { padding:20, paddingBottom:60 },
  avatar:            { alignItems:"center", marginBottom:24 },
  avatarCircle:      { width:88, height:88, borderRadius:44, backgroundColor:Colors.card, borderWidth:1, borderColor:Colors.border, alignItems:"center", justifyContent:"center", marginBottom:10, overflow:"hidden" },
  avatarEmoji:       { fontSize:40 },
  avatarImg:         { width:88, height:88, borderRadius:44 },
  avatarEditBadge:   { position:"absolute", bottom:0, right:0, width:28, height:28, borderRadius:14, backgroundColor:Colors.accent, alignItems:"center", justifyContent:"center", borderWidth:2, borderColor:Colors.bg },
  avatarEditIcon:    { color:Colors.accentText, fontSize:14, fontWeight:"700" },
  avatarHint:        { fontSize:12, color:Colors.accent, marginTop:6, fontWeight:"600" },
  nameRow:           { flexDirection:"row", alignItems:"center", gap:8, marginTop:4 },
  name:              { fontSize:20, fontWeight:"700", color:Colors.t1 },
  identRow:          { flexDirection:"row", justifyContent:"space-between", alignItems:"center", paddingVertical:10, borderBottomWidth:0.5, borderBottomColor:Colors.border },
  identKey:          { color:Colors.t3, fontSize:12, fontWeight:"600" },
  identVal:          { color:Colors.t1, fontSize:13, fontWeight:"500", maxWidth:"60%", textAlign:"right" },
  card:              { backgroundColor:Colors.card, borderRadius:14, padding:16, borderWidth:0.5, borderColor:Colors.border, marginBottom:24 },
  cardRow:           { flexDirection:"row", justifyContent:"space-between", alignItems:"center", marginBottom:6 },
  cardTitle:         { fontSize:14, fontWeight:"600", color:Colors.t1 },
  badge:             { borderRadius:6, paddingHorizontal:8, paddingVertical:3, borderWidth:0.5 },
  badgeText:         { fontSize:11, fontWeight:"600" },
  cardSub:           { fontSize:12, color:Colors.t2 },
  cardNote:          { fontSize:11, color:Colors.t3, marginTop:3 },
  sectionLabel:      { fontSize:10, fontWeight:"700", color:Colors.t3, letterSpacing:0.8, marginBottom:10 },
  emptyVehicle:      { backgroundColor:Colors.card, borderRadius:14, padding:20, alignItems:"center", marginBottom:16, borderWidth:0.5, borderColor:Colors.border },
  emptyText:         { color:Colors.t2, fontSize:13, marginBottom:12 },
  vehicleCard:       { backgroundColor:Colors.card, borderRadius:14, marginBottom:12, borderWidth:0.5, borderColor:Colors.border, overflow:"hidden" },
  vehicleCardActive: { borderColor:Colors.accent+"60" },
  vehicleImg:        { width:"100%", height:120, backgroundColor:Colors.cardAlt },
  vehicleInfo:       { padding:12 },
  vehicleRow:        { flexDirection:"row", alignItems:"center", justifyContent:"space-between", marginBottom:4 },
  vehicleName:       { fontSize:14, fontWeight:"600", color:Colors.t1 },
  activeDot:         { backgroundColor:Colors.accent+"20", borderRadius:6, paddingHorizontal:7, paddingVertical:2 },
  activeDotText:     { color:Colors.accent, fontSize:10, fontWeight:"600" },
  vehiclePlate:      { fontSize:12, color:Colors.t2, marginBottom:4 },
  editVehicleBtn:    { alignSelf:"flex-start", marginTop:8, backgroundColor:Colors.accent+"15", borderRadius:8, paddingHorizontal:10, paddingVertical:5, borderWidth:0.5, borderColor:Colors.accent+"40" },
  editVehicleText:   { color:Colors.accent, fontSize:11, fontWeight:"700" },
  vehicleMeta:       { flexDirection:"row", gap:4 },
  vehicleType:       { fontSize:11, color:Colors.t3 },
  vehicleSeats:      { fontSize:11, color:Colors.t3 },
  addBtn:            { backgroundColor:Colors.card, borderRadius:12, padding:12, alignItems:"center", borderWidth:1, borderColor:Colors.border, marginBottom:24 },
  addBtnText:        { color:Colors.accent, fontSize:13, fontWeight:"600" },
  langRow:           { flexDirection:"row", gap:10, marginBottom:32 },
  langBtn:           { flex:1, backgroundColor:Colors.card, borderRadius:10, padding:12, borderWidth:1, borderColor:Colors.border, alignItems:"center" },
  langBtnActive:     { borderColor:Colors.accent, backgroundColor:Colors.accent+"12" },
  langBtnText:       { fontSize:13, fontWeight:"600", color:Colors.t2 },
  historyBtn:        { backgroundColor:Colors.card, borderRadius:12, padding:14, alignItems:"center", borderWidth:0.5, borderColor:Colors.border, marginBottom:10 },
  historyBtnText:    { color:Colors.t1, fontSize:14, fontWeight:"700" },
  unreadBadge:       { marginLeft:8, minWidth:22, height:22, borderRadius:11, backgroundColor:Colors.red, paddingHorizontal:6, alignItems:"center", justifyContent:"center" },
  unreadBadgeText:   { color:"#fff", fontSize:11, fontWeight:"800" },
  updateRow:         { flexDirection:"row", alignItems:"center", gap:12, backgroundColor:Colors.accent+"14", borderWidth:1, borderColor:Colors.accent+"55", borderRadius:14, padding:13, marginBottom:14 },
  updateBadge:       { minWidth:26, height:26, borderRadius:13, backgroundColor:"#EF4444", alignItems:"center", justifyContent:"center", paddingHorizontal:6 },
  updateBadgeTxt:    { color:"#fff", fontWeight:"900", fontSize:13 },
  updateTitle:       { color:Colors.t1, fontWeight:"800", fontSize:14 },
  updateSub:         { color:Colors.t2, fontSize:11.5, marginTop:1 },
  updateCta:         { color:Colors.accent, fontWeight:"800", fontSize:13 },
  adminBtn:          { backgroundColor:Colors.accent+"12", borderRadius:12, padding:14, alignItems:"center", borderWidth:0.5, borderColor:Colors.accent+"40", marginBottom:10 },
  adminBtnText:      { color:Colors.accent, fontSize:14, fontWeight:"700" },
  signOutBtn:        { backgroundColor:Colors.red+"15", borderRadius:12, padding:14, alignItems:"center", borderWidth:0.5, borderColor:Colors.red+"30" },
  signOutText:       { color:Colors.red, fontSize:14, fontWeight:"600" },
  deleteAccountBtn:  { marginTop:18, padding:12, alignItems:"center" },
  deleteAccountText: { color:Colors.t3, fontSize:13, textDecorationLine:"underline" },
});
