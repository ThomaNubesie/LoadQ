import { useCallback, useEffect, useState } from "react";
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, Image, Alert, ActivityIndicator, Linking, Platform } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useRouter } from "expo-router";
import * as ImagePicker from "expo-image-picker";
import Constants from "expo-constants";
import { AuthAPI } from "../../services/auth";
import { PassengersAPI, Passenger } from "../../services/passengers";
import { MessagesAPI } from "../../services/messages";
import { supabase } from "../../services/supabase";
import { useStrings, setLang } from "../../hooks/useStrings";
import { useAppUpdate } from "../../hooks/useAppUpdate";
import { openStoreListing } from "../../utils/appStore";
import HowToUse from "../../components/HowToUse";
import { clearMyAvatarCache } from "../../hooks/useMyAvatar";
import { Colors } from "../../constants/colors";
import { Lang } from "../../constants/i18n";
import PassengerBottomNav from "../../components/PassengerBottomNav";
import ThemePicker from "../../components/ThemePicker";
import { ReviewsAPI, Review } from "../../services/reviews";
import { Star } from "lucide-react-native";
import { CircleUserRound, Pencil, BookOpen } from "lucide-react-native";

export default function PassengerProfileScreen() {
  const router      = useRouter();
  const { t, lang } = useStrings();
  const update = useAppUpdate();
  const [passenger, setPassenger] = useState<Passenger | null>(null);
  const [showHowTo, setShowHowTo] = useState(false);
  const [authEmail, setAuthEmail] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [unread,    setUnread]    = useState<number>(0);
  const [reviews,   setReviews]   = useState<Review[]>([]);

  useEffect(() => {
    PassengersAPI.getMe().then((p) => { setPassenger(p); if (p?.id) ReviewsAPI.forUser(p.id, "passenger").then(setReviews); });
    supabase.auth.getUser().then(({ data }) => setAuthEmail(data.user?.email ?? null));
  }, []);

  useFocusEffect(useCallback(() => {
    MessagesAPI.unreadCount().then(setUnread);
  }, []));

  const handleSignOut = async () => {
    await AuthAPI.signOut();
    router.replace("/(auth)/language");
  };

  const handleDeleteAccount = () => {
    Alert.alert(
      t.deleteAccount,
      t.deleteAccountBody,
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
    const { url, error } = await PassengersAPI.uploadAvatar(result.assets[0].uri);
    setUploading(false);
    if (error) { Alert.alert(t.error, error); return; }
    if (url) {
      setPassenger(p => p ? { ...p, avatar_url: url } : p);
      clearMyAvatarCache();
    }
  };

  const shortId = passenger?.id ? `#${passenger.id.slice(0, 8).toUpperCase()}` : "—";
  const emailDisplay = passenger?.email || authEmail || "—";
  const phoneDisplay = passenger?.phone || "—";

  return (
    <SafeAreaView style={s.container} edges={["left", "right"]}>
      <View style={s.header}>
        <Text style={s.title}>ME</Text>
        <View style={{ width: 24 }} />
      </View>

      <ScrollView contentContainerStyle={s.inner}>
        {update.available && (
          <TouchableOpacity style={s.updateRow} onPress={update.openStore} activeOpacity={0.85}>
            <View style={s.updateBadge}><Text style={s.updateBadgeTxt}>{update.behind}</Text></View>
            <View style={{ flex: 1 }}>
              <Text style={s.updateTitle}>{t("updateTitle")}</Text>
              <Text style={s.updateSub}>{t("updateSub", { v: update.latest ?? "" })}</Text>
            </View>
            <Text style={s.updateCta}>{t("updateNow")}</Text>
          </TouchableOpacity>
        )}
        {/* Points (2026-12-05): a button to the details screen */}
        <TouchableOpacity onPress={() => router.push("/(passenger)/points" as any)} activeOpacity={0.85}
          style={{ flexDirection: "row", alignItems: "center", backgroundColor: Colors.card, borderWidth: 1, borderColor: Colors.border, borderRadius: 14, padding: 14, marginBottom: 14 }}>
          <Text style={{ fontSize: 20, marginRight: 10 }}>★</Text>
          <View style={{ flex: 1 }}>
            <Text style={{ color: Colors.t1, fontSize: 15, fontWeight: "800" }}>{t("ptsBtn")}</Text>
            <Text style={{ color: Colors.t3, fontSize: 12, marginTop: 1 }}>{t("ptsBtnSub")}</Text>
          </View>
          <Text style={{ color: Colors.t3, fontSize: 20 }}>›</Text>
        </TouchableOpacity>
        <View style={s.avatar}>
          <TouchableOpacity onPress={handlePickAvatar} disabled={uploading} activeOpacity={0.8}>
            <View style={s.avatarCircle}>
              {passenger?.avatar_url ? (
                <Image source={{ uri: passenger.avatar_url }} style={s.avatarImg} />
              ) : (
                <CircleUserRound size={40} color={Colors.t1} strokeWidth={2} />
              )}
              <View style={s.avatarEditBadge}>
                {uploading
                  ? <ActivityIndicator size="small" color={Colors.accentPText} />
                  : <Pencil size={14} color={Colors.accentPText} strokeWidth={2} />}
              </View>
            </View>
          </TouchableOpacity>
          <Text style={s.name}>{passenger?.full_name || t.passengerLabel}</Text>
          <TouchableOpacity onPress={handlePickAvatar} disabled={uploading}>
            <Text style={s.avatarHint}>
              {uploading ? t.loading : (passenger?.avatar_url ? t.changePhoto : t.addPhoto)}
            </Text>
          </TouchableOpacity>
        </View>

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
            <Text style={s.identKey}>{t.passengerId}</Text>
            <Text style={s.identVal} numberOfLines={1}>{shortId}</Text>
          </View>
        </View>

        <Text style={s.sectionLabel}>{t.languageLabel}</Text>
        <View style={s.langRow}>
          {(["en","fr"] as Lang[]).map(l => (
            <TouchableOpacity key={l} style={[s.langBtn, lang===l && s.langBtnActive]} onPress={() => setLang(l)}>
              <Text style={[s.langBtnText, lang===l && { color: Colors.accentP }]}>
                {l === "en" ? "English" : "Français"}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={{ marginTop: 18 }}><ThemePicker /></View>

        <Text style={[s.sectionLabel, { marginTop: 24 }]}>{t.accountLabel}</Text>
        <TouchableOpacity style={s.rowBtn} onPress={() => router.push("/(passenger)/messages" as any)} activeOpacity={0.85}>
          <Text style={s.rowBtnText}>{t.messagesLabel}</Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            {unread > 0 && (
              <View style={s.badge}>
                <Text style={s.badgeText}>{unread > 99 ? "99+" : unread}</Text>
              </View>
            )}
            <Text style={s.rowBtnChevron}>›</Text>
          </View>
        </TouchableOpacity>
        <TouchableOpacity style={s.rowBtn} onPress={handleDeleteAccount} activeOpacity={0.85}>
          <Text style={[s.rowBtnText, { color: Colors.t3 }]}>{t.deleteAccountAction}</Text>
          <Text style={s.rowBtnChevron}>›</Text>
        </TouchableOpacity>

        {reviews.length > 0 && (
          <>
            <Text style={[s.sectionLabel, { marginTop: 24 }]}>{lang === "fr" ? "Avis des chauffeurs" : "Reviews from drivers"}</Text>
            {reviews.slice(0, 8).map((rv, i) => (
              <View key={i} style={{ backgroundColor: Colors.card, borderWidth: 1, borderColor: Colors.border, borderRadius: 12, padding: 12, marginBottom: 8 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Text style={{ color: Colors.t1, fontWeight: "800", fontSize: 12.5, flex: 1 }}>{rv.rater ?? (lang === "fr" ? "Chauffeur" : "Driver")}</Text>
                  <Star size={12} color={Colors.yellow} fill={Colors.yellow} /><Text style={{ color: Colors.yellow, fontWeight: "800", fontSize: 12 }}>{rv.stars}</Text>
                </View>
                {!!rv.text && <Text style={{ color: Colors.t2, fontSize: 12.5, marginTop: 5, lineHeight: 17 }}>"{rv.text}"</Text>}
                {!!(rv.tags && rv.tags.length) && <Text style={{ color: Colors.t3, fontSize: 11, marginTop: 5 }}>{rv.tags.join(" · ")}</Text>}
              </View>
            ))}
          </>
        )}

        <Text style={[s.sectionLabel, { marginTop: 24 }]}>{t.aboutLabel}</Text>
        <TouchableOpacity style={s.rowBtn} onPress={() => Linking.openURL(lang === "fr" ? "https://loadq.ca/fr/privacy" : "https://loadq.ca/privacy")} activeOpacity={0.85}>
          <Text style={s.rowBtnText}>{t.privacy}</Text>
          <Text style={s.rowBtnChevron}>›</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.rowBtn} onPress={() => setShowHowTo(true)} activeOpacity={0.85}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <BookOpen size={16} color={Colors.t1} strokeWidth={2} />
            <Text style={s.rowBtnText}>{lang === "fr" ? "Comment utiliser" : "How to use"}</Text>
          </View>
          <Text style={s.rowBtnChevron}>›</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.rowBtn} onPress={() => Linking.openURL("mailto:support@loadq.ca")} activeOpacity={0.85}>
          <Text style={s.rowBtnText}>{t.support}</Text>
          <Text style={s.rowBtnChevron}>›</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.rowBtn} onPress={() => openStoreListing()} activeOpacity={0.85}>
          <Text style={[s.rowBtnText, { color: Colors.accentP, fontWeight: "700" }]}>{lang === "fr" ? "Mettre à jour l'application" : "Update the app"}</Text>
          <Text style={[s.rowBtnChevron, { color: Colors.accentP }]}>›</Text>
        </TouchableOpacity>
        <View style={[s.rowBtn, { justifyContent: "space-between" }]}>
          <Text style={[s.rowBtnText, { color: Colors.t3 }]}>{t.versionLabel}</Text>
          <Text style={[s.rowBtnText, { color: Colors.t3, fontWeight: "500" }]}>{`${Constants.expoConfig?.version ?? "—"} (${(Platform.OS === "ios" ? Constants.expoConfig?.ios?.buildNumber : Constants.expoConfig?.android?.versionCode) ?? "?"})`}</Text>
        </View>

        {/* Signing out is the last thing on the screen: it is the one row nobody should
            reach by mistake while scanning the account block. */}
        <View style={{ marginTop: 26 }}>
          <TouchableOpacity style={s.rowBtn} onPress={handleSignOut} activeOpacity={0.85}>
            <Text style={[s.rowBtnText, { color: Colors.red, fontWeight: "700" }]}>{t.signOutLabel}</Text>
            <Text style={[s.rowBtnChevron, { color: Colors.red }]}>›</Text>
          </TouchableOpacity>
        </View>

        <View style={{ alignItems: "center", marginTop: 20 }}>
          <Text style={{ color: Colors.t3, fontSize: 11.5, textAlign: "center" }}>{t.ownedBy}</Text>
          <TouchableOpacity onPress={() => Linking.openURL("https://www.concordexpress.ca").catch(() => {})}>
            <Text style={{ color: Colors.accentP, fontSize: 11.5, fontWeight: "600", marginTop: 2 }}>www.concordexpress.ca</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>

      <HowToUse visible={showHowTo} onClose={() => setShowHowTo(false)} role="passenger" />
      <PassengerBottomNav />
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container:         { flex:1, backgroundColor:Colors.bg },
  header:            { flexDirection:"row", alignItems:"center", justifyContent:"space-between", padding:16 },
  title:             { fontSize:17, fontWeight:"700", color:Colors.t1 },
  inner:             { padding:20, paddingBottom:120 },
  updateRow:         { flexDirection:"row", alignItems:"center", gap:12, backgroundColor:Colors.accentP+"14", borderWidth:1, borderColor:Colors.accentP+"55", borderRadius:14, padding:13, marginBottom:16 },
  updateBadge:       { minWidth:26, height:26, borderRadius:13, backgroundColor:"#EF4444", alignItems:"center", justifyContent:"center", paddingHorizontal:6 },
  updateBadgeTxt:    { color:"#fff", fontWeight:"900", fontSize:13 },
  updateTitle:       { color:Colors.t1, fontWeight:"800", fontSize:14 },
  updateSub:         { color:Colors.t2, fontSize:11.5, marginTop:1 },
  updateCta:         { color:Colors.accentP, fontWeight:"800", fontSize:13 },
  avatar:            { alignItems:"center", marginBottom:24 },
  avatarCircle:      { width:88, height:88, borderRadius:44, backgroundColor:Colors.card, borderWidth:1, borderColor:Colors.border, alignItems:"center", justifyContent:"center", marginBottom:10, overflow:"hidden" },
  avatarEmoji:       { fontSize:40 },
  avatarImg:         { width:88, height:88, borderRadius:44 },
  avatarEditBadge:   { position:"absolute", bottom:0, right:0, width:28, height:28, borderRadius:14, backgroundColor:Colors.accentP, alignItems:"center", justifyContent:"center", borderWidth:2, borderColor:Colors.bg },
  avatarEditIcon:    { color:Colors.accentPText, fontSize:14, fontWeight:"700" },
  avatarHint:        { fontSize:12, color:Colors.accentP, marginTop:6, fontWeight:"600" },
  name:              { fontSize:20, fontWeight:"700", color:Colors.t1, marginTop:4 },
  card:              { backgroundColor:Colors.card, borderRadius:14, padding:16, borderWidth:0.5, borderColor:Colors.border, marginBottom:24 },
  identRow:          { flexDirection:"row", justifyContent:"space-between", alignItems:"center", paddingVertical:10, borderBottomWidth:0.5, borderBottomColor:Colors.border },
  identKey:          { color:Colors.t3, fontSize:12, fontWeight:"600" },
  identVal:          { color:Colors.t1, fontSize:13, fontWeight:"500", maxWidth:"60%", textAlign:"right" },
  sectionLabel:      { fontSize:11, fontWeight:"800", color:Colors.t3, letterSpacing:2, marginBottom:10 },
  langRow:           { flexDirection:"row", gap:10, marginBottom:32 },
  langBtn:           { flex:1, backgroundColor:Colors.card, borderRadius:10, padding:12, borderWidth:1, borderColor:Colors.border, alignItems:"center" },
  langBtnActive:     { borderColor:Colors.accentP, backgroundColor:Colors.accentP+"12" },
  langBtnText:       { fontSize:13, fontWeight:"600", color:Colors.t2 },
  rowBtn:            { flexDirection:"row", alignItems:"center", justifyContent:"space-between", backgroundColor:Colors.card, borderRadius:12, paddingHorizontal:16, paddingVertical:14, borderWidth:0.5, borderColor:Colors.border, marginBottom:8 },
  rowBtnText:        { color:Colors.t1, fontSize:14, fontWeight:"600" },
  rowBtnChevron:     { color:Colors.t3, fontSize:20, fontWeight:"300" },
  messagesBtn:       { backgroundColor:Colors.card, borderRadius:12, padding:14, alignItems:"center", borderWidth:0.5, borderColor:Colors.border, marginBottom:10 },
  badge:             { marginLeft:8, minWidth:22, height:22, borderRadius:11, backgroundColor:Colors.red, paddingHorizontal:6, alignItems:"center", justifyContent:"center" },
  badgeText:         { color:"#fff", fontSize:11, fontWeight:"800" },
  messagesBtnText:   { color:Colors.t1, fontSize:14, fontWeight:"700" },
  signOutBtn:        { backgroundColor:Colors.red+"15", borderRadius:12, padding:14, alignItems:"center", borderWidth:0.5, borderColor:Colors.red+"30" },
  deleteAccountBtn:  { marginTop:18, padding:12, alignItems:"center" },
  deleteAccountText: { color:Colors.t3, fontSize:13, textDecorationLine:"underline" },
  signOutText:       { color:Colors.red, fontSize:14, fontWeight:"600" },
});
