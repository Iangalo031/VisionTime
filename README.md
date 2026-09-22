# VisionTime

## Smart Cache Mode v10.10.5

`INSTALL_LOW_REQUEST_MODE.md` documents the Smart Cache release for the
website, optional Windows edge worker, and USB-only Pi branch station. It uses
short-lived private browser responses, local protected worker config caches,
and change-only camera status reports to reduce background requests without
delaying actual attendance event delivery.

## Schedule-gated recognition attendance

Face-recognition `TIME_IN` events now honor the employee's active assigned work
schedule. An event before the scheduled start returns `TOO_EARLY`; an event on
an unassigned work day returns `NON_WORK_DAY`. Overnight shifts are resolved to
the date on which the shift started. Manual administrator corrections remain
available and are not blocked by this recognition-only gate.

This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
