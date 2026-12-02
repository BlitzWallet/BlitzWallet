import { BrantaEnvironment, BrantaService } from '@branta-ops/branta';

const service = new BrantaService({
  environment: BrantaEnvironment.Production,
});

export async function handleBrantaVerification(qrCode) {
  try {
    return await service.verify(qrCode ?? '');
  } catch (err) {
    console.log('Error retriving branta verification', err);
    return null;
  }
}
