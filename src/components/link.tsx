import NextLink from "next/link";

/** Every app page is rendered per user from the database, so prefetching each visible row would multiply load. Navigation shows loading.tsx instead. */
export default function Link(props: React.ComponentProps<typeof NextLink>) {
  return <NextLink prefetch={false} {...props} />;
}
