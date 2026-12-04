// Review thread pass 1 (parked/review-src/gen_review.py). Seams between rzyokai and rzshrine, data only.
if (Platform.isLoaded('rzyokai') && Platform.isLoaded('rzshrine')) {
  // A Kegare Mask had no use on the light side. A wayshrine takes it as one day's offering (burned clean).
  ServerEvents.tags('item', e => { e.add('rzshrine:offerings', 'rzyokai:kegare_mask') })
}
// "The Stone Cracks" (rzlore:yokai/stone) is granted by rzyokai itself from 0.36.0, for real camp stones only.
