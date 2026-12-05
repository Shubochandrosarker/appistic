import AuthForm from "../AuthForm";

export const metadata = { title: "Create an account - Appistic" };
export default async function Signup({ searchParams }: { searchParams: Promise<{ billing?: string }> }) {
  const { billing } = await searchParams;
  return <AuthForm mode="signup" billing={billing} />;
}
