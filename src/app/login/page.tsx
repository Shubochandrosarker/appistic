import AuthForm from "../AuthForm";

export const metadata = { title: "Log in - Appistic" };
export default async function Login({ searchParams }: { searchParams: Promise<{ billing?: string }> }) {
  const { billing } = await searchParams;
  return <AuthForm mode="login" billing={billing} />;
}
