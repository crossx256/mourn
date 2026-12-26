<template>
  <q-page>
    <div class="m-page m-page--narrow">
      <PageHeader title="terms">
        <span class="terms-revision">February 2026</span>
      </PageHeader>

      <div class="terms">
        <section v-for="group in groups" :key="group.title" class="m-card">
          <h2 class="m-section-title">{{ group.title }}</h2>
          <article v-for="section in group.sections" :key="section.title">
            <h3>{{ section.title }}</h3>
            <p class="m-prose">{{ section.body }}</p>
          </article>
        </section>
        <p class="m-prose">Continuing to use Mourn means you agree to these terms.</p>
      </div>
    </div>
  </q-page>
</template>

<script setup lang="ts">
import { useMeta } from 'quasar';
import PageHeader from 'src/components/PageHeader.vue';

useMeta({
  title: 'protocol — mourn',
  meta: {
    description: {
      name: 'description',
      content: 'MOURN terms and legal documentation.',
    },
  },
});

// Community / Sanctuary Terms (The "Vibe" & Data)
const communitySections = [
  {
    title: 'Your Data',
    body: 'We collect minimal account and usage data (emails, usernames, IP addresses, and site activity) only to operate MOURN. We don’t sell your data or share it for advertising, profiling, or marketing. Server logs are stored for up to 7 days and then deleted. Our goal is to minimize or fully remove IP logging in the future.',
  },
  {
    title: 'Conduct',
    body: 'Do not break the law; do not break the machine. We reserve the right to exile any user that threatens the ecosystem without warning or explanation.',
  },
  {
    title: 'The Veil',
    body: 'Access is a privilege reserved for those 16 years or older. If you are under 18, you confirm you have permission from a parent or legal guardian. You navigate MOURN at your own risk.',
  },
  {
    title: 'Traces',
    body: 'Cookies and analytics are the breadcrumbs required to keep the website functional. By stepping forward, you accept the digital trail you leave behind.',
  },
];

// Heavy Legal Stuff (Jurisdiction, Arbitration, XMR)
const legalSections = [
  {
    title: 'Liability & Risk',
    body: 'The service is provided “as is” without warranties of any kind. The collective is not liable for any direct, indirect, incidental, or consequential damages, data loss, downtime, or chaos. For paid users, total liability is capped at the amount actually paid to access MOURN in the last 30 days. Free users have a $0 liability cap.',
  },
  {
    title: 'XMR & Financial Transactions',
    body: 'All Monero (XMR) payments are manual and final. Given the nature of privacy coins, MOURN is not liable for lost funds due to incorrect addresses, network failure, or exchange rate volatility during the manual verification process by Operatives.',
  },
  {
    title: 'Jurisdiction',
    body: 'These terms are governed by the laws of Lebanon, without regard to conflict-of-law principles. You irrevocably consent to the exclusive jurisdiction of the courts located in Beirut, Lebanon, for any dispute arising from these terms.',
  },
  {
    title: 'Disputes & Arbitration',
    body: 'You waive any right to participate in class actions or collective proceedings. Any dispute that cannot be resolved informally (30-day notice required) must be resolved through binding arbitration on an individual basis in the specified jurisdiction.',
  },
];

const groups = [
  { title: 'Terms & Conditions', sections: communitySections },
  { title: 'Legalities', sections: legalSections },
];
</script>

<style scoped>
.terms {
  display: flex;
  flex-direction: column;
  gap: var(--sp-4);
}

.terms-revision {
  color: var(--dash-muted);
  font-size: var(--fs-sm);
}

.terms article + article {
  margin-top: var(--sp-5);
}

.terms h3 {
  margin: 0 0 var(--sp-1);
  color: var(--dash-text);
  font-size: var(--fs-md);
  font-weight: 600;
  line-height: 1.5;
  letter-spacing: 0;
}

.terms p {
  margin: 0;
}
</style>
