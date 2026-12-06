'use client';

import { ServiceError } from '@/app/components/ServiceBoundary';

export default function Error({ reset }: { error: Error; reset: () => void }) {
  return <ServiceError label="Renovation estimate" reset={reset} />;
}
