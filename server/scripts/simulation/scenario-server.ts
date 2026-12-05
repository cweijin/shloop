import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module.js';
import { AgentModule } from '../../src/agent/agent.module.js';
import { EXPERIMENT_BOOT } from '../../src/abtest/experiment-boot.js';
import { EventBusService } from '../../src/common/event-bus.service.js';
import { PackService } from '../../src/common/pack.service.js';
import { EVENTS, FakeStoreApi, StoreApi, type Proposal, type StoreView, type Topic } from '../../src/contracts/index.js';
import { scenarioPages, type ScenarioName } from './scenarios.js';

// A scenario supplies a known proposal and two example pages. Shoppers still use the actual HTTP application.
@Module({}) class ScenarioProposalsModule {}

const predictions: Record<ScenarioName, [Topic, string]> = {
  name: ['product_name_misleading', 'Adding catalog sizing to the name will reduce sizing questions.'],
  description: ['product_description_misleading', 'Adding size, material and care details will reduce unanswered questions.'],
  bundle: ['bundle_offer', 'Offering the full basket as an affordable set will increase conversion.'],
  swap: ['bundle_swap', 'Offering crew socks in the existing set will increase conversion.'],
  colour: ['bundle_swap', 'Letting shoppers choose the second Thermal Duo top in navy will reduce colour enquiries.'],
};

export async function startScenario(name: ScenarioName) {
  const { store, products, policies, rules } = new PackService().load();
  let live: StoreView = { versionId: 'v0', store, products, policies };
  const scenario = scenarioPages(name, live, rules);
  const adapter = new FakeStoreApi();
  adapter.snapshot = () => structuredClone(live);
  adapter.rules = () => structuredClone(rules);
  adapter.preview = () => structuredClone(scenario.variant);
  adapter.apply = (patches, reason) => {
    live = { ...scenario.variant, versionId: 'v1' };
    return { id: 'v1', parentId: 'v0', patches, reason, createdAt: new Date().toISOString() };
  };
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideModule(AgentModule).useModule(ScenarioProposalsModule)
    .overrideProvider(StoreApi).useValue(adapter)
    .overrideProvider(EXPERIMENT_BOOT).useValue('000001').compile();
  const app = module.createNestApplication({ logger: false });
  try {
    app.setGlobalPrefix('api');
    await app.listen(0, '127.0.0.1');
    const [topic, hypothesis] = predictions[name];
    const id = 'scenario_' + name;
    const trigger = { id: id + '_trigger', productId: scenario.patch.productId ?? scenario.landing, topic, customers: 0, messageIds: [] };
    const proposal: Proposal = { id, trigger, hypothesis, patches: [scenario.patch], attempt: 1, createdAt: new Date().toISOString(),
      diagnosis: { id: id + '_diagnosis', triggerId: trigger.id, rootCause: 'Manually supplied simulator scenario.', evidence: [] } };
    module.get(EventBusService).emit(EVENTS.proposalValidated,
      { proposal, verdict: { proposalId: proposal.id, status: 'pass', violations: [] } });
    return { app, url: await app.getUrl(), scenario };
  } catch (error) {
    await app.close();
    throw error;
  }
}
