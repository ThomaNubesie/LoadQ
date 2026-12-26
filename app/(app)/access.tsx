// Profile → Mon accès (mockup C, 2026-12-26).
import { useRouter } from "expo-router";
import AccessScreen from "../../components/AccessScreen";
export default function Access() {
  const router = useRouter();
  return <AccessScreen onBack={() => router.back()} />;
}
