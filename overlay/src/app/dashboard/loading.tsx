export default function DashboardLoading() {
  return (
    <main aria-busy="true" className="min-h-screen bg-[#f6f8fc] p-5 dark:bg-[#070b14] sm:p-8">
      <div className="mx-auto max-w-7xl animate-pulse space-y-6">
        <div className="h-16 rounded-2xl bg-slate-200 dark:bg-slate-800" />
        <div className="h-44 rounded-3xl bg-slate-200 dark:bg-slate-800" />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => <div key={index} className="h-44 rounded-3xl bg-slate-200 dark:bg-slate-800" />)}
        </div>
      </div>
    </main>
  );
}
