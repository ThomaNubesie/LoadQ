import { useUnreadAlerts } from "../hooks/useUnreadAlerts";
import { View, Text, TouchableOpacity, StyleSheet, Image } from "react-native";
import { useRouter, usePathname } from "expo-router";
import { ListOrdered, CarFront, Package, Bell, CircleUserRound, LucideIcon } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useStrings } from "../hooks/useStrings";
import { useMyAvatar } from "../hooks/useMyAvatar";
import { Colors } from "../constants/colors";

export interface NavItem {
  icon:  LucideIcon;
  label: string;
  route: string;
  match: string;        // path fragment used to decide if this item is the active one
  isProfile?: boolean;  // render the user's avatar instead of the emoji icon
}

interface Props {
  items?: NavItem[]; // overrides the default driver nav
}

export default function BottomNav({ items }: Props) {
  const router   = useRouter();
  const pathname = usePathname();
  const insets   = useSafeAreaInsets();
  const { t }    = useStrings();
  const avatar   = useMyAvatar();
  const unread   = useUnreadAlerts();   // 2026-12-25: count on the Alerts bell

  const defaultItems: NavItem[] = [
    { icon: ListOrdered,     label: t.queue,         route: "/(app)/queue",      match: "/queue"      },
    { icon: CarFront,        label: t.myLoading,     route: "/(app)/my-loading", match: "/my-loading" },
    { icon: Package,         label: t.deliveries,    route: "/(app)/deliveries", match: "/deliveries" },
    { icon: Bell,            label: t.notifications, route: "/(app)/alerts",     match: "/alerts"     },
    { icon: CircleUserRound, label: t.profile,       route: "/(app)/profile",    match: "/profile", isProfile: true },
  ];

  const list = items ?? defaultItems;

  return (
    <View style={[s.bar, { paddingBottom: 8 + insets.bottom }]}>
      {list.map(item => {
        const active = pathname.startsWith(item.match);
        const showAvatar = item.isProfile && !!avatar;
        return (
          <TouchableOpacity
            key={item.route}
            style={[s.item, active && s.itemActive]}
            onPress={() => { if (!active) router.replace(item.route as any); }}
            activeOpacity={0.7}
          >
            {showAvatar ? (
              <Image
                source={{ uri: avatar! }}
                style={[s.avatar, active && s.avatarActive]}
              />
            ) : (
              <View><item.icon size={18} color={active ? Colors.accent : Colors.t3} strokeWidth={2} />
                {item.match === "/alerts" && unread > 0 && <View style={{ position: "absolute", top: -4, right: -9, minWidth: 17, height: 17, borderRadius: 9, backgroundColor: "#E5484D", alignItems: "center", justifyContent: "center", paddingHorizontal: 4 }}><Text style={{ color: "#fff", fontSize: 10.5, fontWeight: "900" }}>{unread > 9 ? "9+" : unread}</Text></View>}</View>
            )}
            <Text style={[s.label, active && s.labelActive]} numberOfLines={1}>{item.label}</Text>
            {active && <View style={s.indicator} />}
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  bar:          { flexDirection:"row", backgroundColor:Colors.card, borderTopWidth:0.5, borderTopColor:Colors.border, paddingTop:8, paddingBottom:8 },
  item:         { flex:1, alignItems:"center", gap:3, paddingVertical:2 },
  itemActive:   { },
  icon:         { fontSize:18, opacity:0.55 },
  iconActive:   { opacity:1 },
  avatar:       { width:22, height:22, borderRadius:11, opacity:0.6, backgroundColor:Colors.cardAlt },
  avatarActive: { opacity:1, borderWidth:1.5, borderColor:Colors.accent },
  label:        { fontSize:10, color:Colors.t3, fontWeight:"500" },
  labelActive:  { color:Colors.accent, fontWeight:"700" },
  indicator:    { position:"absolute", top:0, width:24, height:2, borderRadius:1, backgroundColor:Colors.accent },
});
