#!/usr/bin/env bash
# One-off: lets GitHub Actions (only the qintelli/RaceYah repo) deploy to Firebase project raceyah
# with Workload Identity Federation, so no key file exists anywhere. Safe to run again.
set -euo pipefail
P=raceyah; N=$(gcloud projects describe $P --format='value(projectNumber)')
SA=github-deployer@$P.iam.gserviceaccount.com; REPO=qintelli/RaceYah
gcloud services enable iamcredentials.googleapis.com sts.googleapis.com --project $P -q
gcloud iam service-accounts describe $SA --project $P >/dev/null 2>&1 || \
  gcloud iam service-accounts create github-deployer --project $P --display-name "GitHub deploy (Race Yah)" -q
for R in roles/firebase.admin roles/cloudfunctions.admin roles/run.admin roles/iam.serviceAccountUser \
         roles/artifactregistry.admin roles/serviceusage.serviceUsageConsumer roles/cloudscheduler.admin \
         roles/eventarc.admin roles/secretmanager.viewer roles/cloudbuild.builds.editor; do
  gcloud projects add-iam-policy-binding $P --member "serviceAccount:$SA" --role $R --condition=None -q >/dev/null
done
gcloud iam workload-identity-pools describe github --location global --project $P >/dev/null 2>&1 || \
  gcloud iam workload-identity-pools create github --location global --project $P --display-name "GitHub" -q
gcloud iam workload-identity-pools providers describe raceyah-repo --workload-identity-pool github --location global --project $P >/dev/null 2>&1 || \
  gcloud iam workload-identity-pools providers create-oidc raceyah-repo --workload-identity-pool github --location global --project $P \
    --issuer-uri https://token.actions.githubusercontent.com \
    --attribute-mapping "google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
    --attribute-condition "assertion.repository=='$REPO' && assertion.ref=='refs/heads/main'" -q
gcloud iam service-accounts add-iam-policy-binding $SA --project $P --role roles/iam.workloadIdentityUser \
  --member "principalSet://iam.googleapis.com/projects/$N/locations/global/workloadIdentityPools/github/attribute.repository/$REPO" -q >/dev/null
echo "PROVIDER=projects/$N/locations/global/workloadIdentityPools/github/providers/raceyah-repo"
echo "SA=$SA"
