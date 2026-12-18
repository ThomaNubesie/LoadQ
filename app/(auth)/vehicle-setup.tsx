import { useState, useEffect } from "react";
import { ActivityIndicator, Image, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View, KeyboardAvoidingView, Platform } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { supabase } from "../../services/supabase";
import { DriversAPI } from "../../services/drivers";
import { resolveHome } from "../../services/authRoute";
import { useStrings } from "../../hooks/useStrings";
import { Colors } from "../../constants/colors";
import Wordmark from "../../components/Wordmark";
import { VehicleType } from "../../constants/types";
import { getSeatsForType, getSeatsForModel, CAR_COLORS } from "../../constants/vehicles";
import { getVehicleImageUrl } from "../../utils/vehicleImage";
import { ArrowLeft, ArrowRight } from "lucide-react-native";

// Years: newest first, sorted correctly
const CURRENT_YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: 30 }, (_, i) => String(CURRENT_YEAR - i));

function detectType(make: string, model: string): VehicleType {
  const m = (make + " " + model).toLowerCase();
  if (m.includes("hiace") || m.includes("urvan") || m.includes("sprinter") ||
      m.includes("transit") || m.includes("express") || m.includes("savana") ||
      m.includes("nv350") || m.includes("master")) return "minibus";
  if (m.includes("coaster") || m.includes("econoline") || m.includes("e-series") ||
      m.includes("promaster") || m.includes("metris")) return "van";
  if (m.includes("q7") || m.includes("q8") || m.includes("x5") || m.includes("x7") ||
      m.includes("gls") || m.includes("suburban") || m.includes("tahoe") ||
      m.includes("yukon") || m.includes("expedition") || m.includes("sequoia") ||
      m.includes("highlander") || m.includes("4runner") || m.includes("land cruiser") ||
      m.includes("pilot") || m.includes("odyssey") || m.includes("sienna") ||
      m.includes("armada") || m.includes("pathfinder") || m.includes("explorer") ||
      m.includes("durango") || m.includes("traverse") || m.includes("escalade") ||
      m.includes("telluride") || m.includes("palisade") || m.includes("santa fe") ||
      m.includes("grand cherokee") || m.includes("wagoneer") || m.includes("navigator") ||
      m.includes("cx-9") || m.includes("ascent") || m.includes("atlas") ||
      m.includes("pacifica") || m.includes("carnival") || m.includes("sorento") ||
      m.includes("rav4") || m.includes("cr-v") || m.includes("escape") ||
      m.includes("equinox") || m.includes("blazer") || m.includes("cherokee") ||
      m.includes("wrangler") || m.includes("bronco") || m.includes("model x") ||
      m.includes("xc90") || m.includes("qx80") || m.includes("qx60") ||
      m.includes("lx") || m.includes("gx") || m.includes("mdx") ||
      m.includes("enclave") || m.includes("acadia") || m.includes("xt6") ||
      m.includes("outlander") || m.includes("pajero") || m.includes("prado") ||
      m.includes("fortuner") || m.includes("discovery")) return "suv";
  return "sedan";
}

export default function VehicleSetupScreen() {
  const router     = useRouter();
  const insets     = useSafeAreaInsets();
  const { t }  = useStrings();

  const [step,    setStep]    = useState<"year"|"make"|"model"|"plate">("year");
  const [year,    setYear]    = useState("");
  const [make,    setMake]    = useState("");
  const [model,   setModel]   = useState("");
  const [plate,   setPlate]   = useState("");
  const [color,   setColor]   = useState("");
  const [makes,   setMakes]   = useState<string[]>([]);
  const [models,  setModels]  = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [search,  setSearch]  = useState("");
  const [error,   setError]   = useState("");
  const [saving,  setSaving]  = useState(false);
  const [invalid, setInvalid] = useState<{ plate?: string; color?: string }>({});

  useEffect(() => {
    if (!year) return;
    setLoading(true);
    setMakes([]);
    fetch("https://vpic.nhtsa.dot.gov/api/vehicles/GetMakesForVehicleType/car?format=json")
      .then(r => r.json())
      .then(data => {
        const list = (data.Results || []).map((r: any) => r.MakeName).sort();
        setMakes(list);
        setLoading(false);
      })
      .catch(() => {
        setMakes(["Acura","Audi","BMW","Buick","Cadillac","Chevrolet","Chrysler","Dodge","Ford","GMC","Honda","Hyundai","Infiniti","Jeep","Kia","Land Rover","Lexus","Lincoln","Mazda","Mercedes-Benz","Mitsubishi","Nissan","Ram","Subaru","Tesla","Toyota","Volkswagen","Volvo"]);
        setLoading(false);
      });
  }, [year]);

  useEffect(() => {
    if (!year || !make) return;
    setLoading(true);
    setModels([]);
    fetch(`https://vpic.nhtsa.dot.gov/api/vehicles/GetModelsForMakeYear/make/${encodeURIComponent(make)}/modelyear/${year}?format=json`)
      .then(r => r.json())
      .then(data => {
        const list = (data.Results || []).map((r: any) => r.Model_Name).filter(Boolean).sort();
        setModels(list.length > 0 ? list : ["Other"]);
        setLoading(false);
      })
      .catch(() => {
        setModels(["Other"]);
        setLoading(false);
      });
  }, [year, make]);

  const filtered = (list: string[]) =>
    search ? list.filter(i => i.toLowerCase().includes(search.toLowerCase())) : list;

  const detectedType = make && model ? detectType(make, model) : "sedan";
  const modelSeats   = make && model ? getSeatsForModel(make, model) : 0;
  const seats        = modelSeats || getSeatsForType(detectedType);

  const handleSave = async () => {
    setError("");
    const errs: { plate?: string; color?: string } = {};
    if (!plate.trim()) errs.plate = t.fieldRequired;
    if (!color)        errs.color = t.selectAnOption;
    if (errs.plate || errs.color) { setInvalid(errs); return; }
    setInvalid({});
    setSaving(true);

    // Make sure driver row exists first
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setError("Not authenticated"); setSaving(false); return; }

    // Ensure a drivers row exists for this auth user before adding a vehicle.
    // If RLS blocks this, the vehicle FK insert would fail with a cryptic error.
    const { data: existing } = await supabase
      .from("drivers").select("id").eq("id", user.id).maybeSingle();
    if (!existing) {
      const { error: drvErr } = await supabase.from("drivers").insert({
        id:        user.id,
        phone:     user.phone || user.email || "",
        full_name: "Driver",
        subscription_status: "trialing",
        trial_ends_at: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString(),
      });
      if (drvErr) {
        setError(`Couldn't create driver profile: ${drvErr.message}`);
        setSaving(false);
        return;
      }
    }

    const { error: err } = await DriversAPI.addVehicle({
      type:  detectedType,
      make:  make.trim(),
      model: model.trim(),
      year:  parseInt(year),
      plate: plate.trim().toUpperCase(),
      color,
    });
    setSaving(false);
    if (err) { setError(err); return; }
    // New drivers are on a 14-day trial → resolveHome sends them straight
    // into the app. No legacy "recovery email" step, no subscription gate.
    router.replace((await resolveHome()) as any);
  };

  const renderList = (items: string[], onSelect: (v: string) => void) => (
    <View style={s.listBox}>
      <TextInput
        style={s.search}
        value={search}
        onChangeText={setSearch}
        placeholder="Search..."
        placeholderTextColor={Colors.t3}
      />
      {loading ? (
        <ActivityIndicator color={Colors.accent} style={{ marginTop:20, marginBottom:20 }} />
      ) : (
        <View>
          {filtered(items).map(item => (
            <TouchableOpacity
              key={item}
              style={s.listItem}
              onPress={() => { onSelect(item); setSearch(""); }}
              activeOpacity={0.7}
            >
              <Text style={s.listItemText}>{item}</Text>
              <Text style={{ color:Colors.t3, fontSize:16 }}>›</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
    </View>
  );

  return (
    <SafeAreaView style={s.container}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={Platform.OS === "ios" ? insets.top : 0}
      >
      <ScrollView contentContainerStyle={s.inner} keyboardShouldPersistTaps="handled">
        <TouchableOpacity onPress={() => {
          if (step === "year")  router.canGoBack() ? router.back() : router.replace("/(app)/profile");
          else if (step === "make")  setStep("year");
          else if (step === "model") setStep("make");
          else setStep("model");
        }} style={s.backBtn}>
          <View style={{ flexDirection:"row", alignItems:"center", gap:6 }}>
            <ArrowLeft size={14} color={Colors.t2} strokeWidth={2} />
            <Text style={s.backText}>{t.back}</Text>
          </View>
        </TouchableOpacity>

        <Wordmark style={s.logo} />
        <View style={s.stepRow}>
          <Text style={s.stepText}>2 {t.stepOf} 3</Text>
          <View style={s.stepBar}><View style={[s.stepFill, { width:"66%" }]} /></View>
        </View>
        <Text style={s.title}>{t.setupVehicle}</Text>

        {/* Breadcrumb */}
        <View style={s.breadcrumb}>
          <Text style={[s.crumb, year ? s.crumbDone : s.crumbActive]}>{year || "Year"}</Text>
          {year && <><Text style={s.crumbSep}>›</Text><Text style={[s.crumb, make ? s.crumbDone : s.crumbActive]}>{make || "Make"}</Text></>}
          {make && <><Text style={s.crumbSep}>›</Text><Text style={[s.crumb, model ? s.crumbDone : s.crumbActive]}>{model || "Model"}</Text></>}
        </View>

        {/* Year */}
        {step === "year" && (
          <>
            <Text style={s.stepTitle}>Select year</Text>
            <View style={{ flexDirection:"row", flexWrap:"wrap", gap:8 }}>
              {YEARS.map(item => (
                <TouchableOpacity
                  key={item}
                  style={[s.yearBtn, year === item && s.yearBtnActive]}
                  onPress={() => { setYear(item); setStep("make"); setMake(""); setModel(""); }}
                  activeOpacity={0.7}
                >
                  <Text style={[s.yearBtnText, year === item && { color:Colors.accent }]}>{item}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </>
        )}

        {/* Make */}
        {step === "make" && (
          <>
            <Text style={s.stepTitle}>Select make</Text>
            {renderList(makes, (v) => { setMake(v); setStep("model"); setModel(""); })}
          </>
        )}

        {/* Model */}
        {step === "model" && (
          <>
            <Text style={s.stepTitle}>Select model</Text>
            {renderList(models, (v) => { setModel(v); setStep("plate"); })}
          </>
        )}

        {/* Plate */}
        {step === "plate" && (
          <>
            <View style={s.summaryCard}>
              <Image
                source={{ uri: getVehicleImageUrl(make, model, parseInt(year), "side", color || undefined) }}
                style={s.vehicleImg}
                resizeMode="contain"
              />
              <Text style={s.summaryTitle}>{year} {make} {model}</Text>
              <View style={s.summaryMetaRow}>
                <View style={s.typeBadge}>
                  <Text style={s.typeBadgeText}>{detectedType.replace("_"," ")} · {seats} seats</Text>
                </View>
                {!!color && (
                  <View style={s.colorPreview}>
                    <View style={[s.colorPreviewSwatch, { backgroundColor: CAR_COLORS.find(c => c.name === color)?.hex || "#888" }]} />
                    <Text style={s.colorPreviewText}>{color}</Text>
                  </View>
                )}
              </View>
            </View>

            <Text style={s.label}>{t.plateNumber.toUpperCase()}</Text>
            <TextInput
              style={[s.input, invalid.plate && s.inputError]}
              value={plate}
              onChangeText={v => { setPlate(v.toUpperCase()); setError(""); setInvalid(p => ({ ...p, plate: undefined })); }}
              placeholder="ABC-1234"
              placeholderTextColor={Colors.t3}
              autoCapitalize="characters"
            />
            {!!invalid.plate && <Text style={s.fieldMsg}>{invalid.plate}</Text>}

            <Text style={s.label}>CAR COLOUR</Text>
            <View style={[s.colorRow, invalid.color && s.colorRowError]}>
              {CAR_COLORS.map(c => (
                <TouchableOpacity
                  key={c.name}
                  style={[s.colorChip, color === c.name && s.colorChipActive]}
                  onPress={() => { setColor(c.name); setError(""); setInvalid(p => ({ ...p, color: undefined })); }}
                  activeOpacity={0.8}
                >
                  <View style={[s.swatch, { backgroundColor: c.hex }]} />
                  <Text style={[s.colorText, color === c.name && { color: Colors.accent }]}>{c.name}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {!!invalid.color && <Text style={s.fieldMsg}>{invalid.color}</Text>}

            {!!error && <Text style={s.error}>{error}</Text>}

            <TouchableOpacity
              style={[s.btn, saving && s.btnOff]}
              onPress={handleSave}
              disabled={saving}
              activeOpacity={0.85}
            >
              <View style={{ flexDirection:"row", alignItems:"center", gap:6 }}>
                <Text style={s.btnText}>{saving ? t.loading : t.next}</Text>
                {!saving && <ArrowRight size={16} color={Colors.accentText} strokeWidth={2} />}
              </View>
            </TouchableOpacity>
          </>
        )}
      </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container:      { flex:1, backgroundColor:Colors.bg },
  inner:          { padding:24, paddingBottom:60, paddingTop:72 },
  backBtn:        { position:"absolute", top:24, left:24, zIndex:10 },
  backText:       { color:Colors.t2, fontSize:14 },
  logo:           { fontSize:24, fontWeight:"900", color:Colors.accent, letterSpacing:3, marginBottom:16, textAlign:"center" },
  stepRow:        { marginBottom:16 },
  stepText:       { color:Colors.t3, fontSize:11, marginBottom:6 },
  stepBar:        { height:3, backgroundColor:Colors.border, borderRadius:2 },
  stepFill:       { height:3, backgroundColor:Colors.accent, borderRadius:2 },
  title:          { fontSize:22, fontWeight:"700", color:Colors.t1, marginBottom:12 },
  breadcrumb:     { flexDirection:"row", alignItems:"center", gap:6, marginBottom:20, flexWrap:"wrap" },
  crumb:          { fontSize:13, color:Colors.t3, fontWeight:"500" },
  crumbDone:      { color:Colors.accent },
  crumbActive:    { color:Colors.t1 },
  crumbSep:       { color:Colors.t3, fontSize:13 },
  stepTitle:      { fontSize:16, fontWeight:"600", color:Colors.t1, marginBottom:12 },
  listBox:        { backgroundColor:Colors.card, borderRadius:14, borderWidth:1, borderColor:Colors.border, overflow:"hidden", marginBottom:16 },
  search:         { padding:14, color:Colors.t1, fontSize:14, borderBottomWidth:0.5, borderBottomColor:Colors.border },
  listItem:       { flexDirection:"row", alignItems:"center", justifyContent:"space-between", padding:14, borderBottomWidth:0.5, borderBottomColor:Colors.border },
  listItemText:   { color:Colors.t1, fontSize:14 },
  yearBtn:        { width:"23%", backgroundColor:Colors.card, borderRadius:10, padding:12, alignItems:"center", borderWidth:1, borderColor:Colors.border },
  yearBtnActive:  { borderColor:Colors.accent, backgroundColor:Colors.accent+"15" },
  yearBtnText:    { color:Colors.t2, fontSize:13, fontWeight:"500" },
  summaryCard:    { backgroundColor:Colors.card, borderRadius:14, padding:16, borderWidth:1, borderColor:Colors.accent+"40", marginBottom:24 },
  vehicleImg:     { width:"100%", height:140, borderRadius:10, marginBottom:12 },
  summaryTitle:   { fontSize:18, fontWeight:"700", color:Colors.t1, marginBottom:8 },
  summaryMetaRow: { flexDirection:"row", alignItems:"center", gap:10, flexWrap:"wrap" },
  typeBadge:      { backgroundColor:Colors.accent+"20", borderRadius:8, paddingHorizontal:10, paddingVertical:4, alignSelf:"flex-start" },
  typeBadgeText:  { color:Colors.accent, fontSize:12, fontWeight:"600" },
  colorPreview:   { flexDirection:"row", alignItems:"center", gap:6, backgroundColor:Colors.bg, borderRadius:8, paddingHorizontal:10, paddingVertical:4, borderWidth:1, borderColor:Colors.border },
  colorPreviewSwatch: { width:14, height:14, borderRadius:7, borderWidth:0.5, borderColor:Colors.border },
  colorPreviewText: { color:Colors.t1, fontSize:12, fontWeight:"600" },
  label:          { fontSize:10, fontWeight:"700", color:Colors.t3, letterSpacing:0.8, marginBottom:6 },
  input:          { backgroundColor:Colors.card, borderRadius:12, borderWidth:1, borderColor:Colors.border, padding:14, color:Colors.t1, fontSize:15, marginBottom:16 },
  inputError:     { borderColor:Colors.red, marginBottom:4 },
  fieldMsg:       { color:Colors.red, fontSize:12, marginBottom:14 },
  colorRowError:  { borderWidth:1, borderColor:Colors.red, borderRadius:12, padding:8, marginBottom:8 },
  colorRow:       { flexDirection:"row", flexWrap:"wrap", gap:8, marginBottom:16 },
  colorChip:      { flexDirection:"row", alignItems:"center", gap:6, paddingHorizontal:10, paddingVertical:8, borderRadius:10, borderWidth:1, borderColor:Colors.border, backgroundColor:Colors.card },
  colorChipActive:{ borderColor:Colors.accent, backgroundColor:Colors.accent+"15" },
  swatch:         { width:14, height:14, borderRadius:7, borderWidth:0.5, borderColor:Colors.border },
  colorText:      { color:Colors.t2, fontSize:12, fontWeight:"600" },
  error:          { color:Colors.red, fontSize:13, marginBottom:12 },
  btn:            { backgroundColor:Colors.accent, borderRadius:14, padding:16, alignItems:"center" },
  btnOff:         { opacity:0.4 },
  btnText:        { fontSize:16, fontWeight:"700", color:Colors.accentText },
});
