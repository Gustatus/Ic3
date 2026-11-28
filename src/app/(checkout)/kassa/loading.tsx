export default function CheckoutLoading() {
  return (
    <div
      role="status"
      className="mx-auto flex min-h-[50vh] w-full max-w-6xl items-center justify-center px-4"
    >
      <div className="flex items-center gap-3 text-ice/80">
        <span className="h-2 w-2 animate-pulse rounded-full bg-ice" />
        <span className="h-2 w-2 animate-pulse rounded-full bg-ice [animation-delay:120ms]" />
        <span className="h-2 w-2 animate-pulse rounded-full bg-ice [animation-delay:240ms]" />
        <span className="ml-2 font-display text-xs uppercase tracking-[0.35em]">
          Laddar kassan
        </span>
      </div>
    </div>
  );
}
