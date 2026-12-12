// Only a local development server can opt out of service-role features.
export const localReview = process.env.NODE_ENV === "development" && process.env.OA_LOCAL_REVIEW === "1" && !process.env.SUPABASE_SERVICE_ROLE_KEY
