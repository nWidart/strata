# Specialization packs

A pack is a set of ready-made specializations (Archi's "profiles"): "Function App" is a Node
with the specialization "Function App", its icon and a few defaults. strata bundles five packs:
Azure, AWS, Google Cloud, Kubernetes and Generic. In the app, a pack's kinds sit in the creation
dock (grouped under the pack's name), the element picker (E) and ⌘K before the model has them.
Creating one adds its specialization to the model in the same undo step. ⌘K › "Import
specializations…" copies chosen kinds into the model without creating anything.

## Layout

```
presets/packs/<pack>/manifest.json   the pack's kinds, categories and defaults
presets/packs/<pack>/icons/          one icon per kind: a PNG (vendor) or an SVG (strata-drawn)
presets/packs/<pack>.archimate       the built pack, written by scripts/build-packs
```

A built pack is a normal Archi model in Archi's archive format (a ZIP with `model.xml` and
`images/`). It holds Archi's default folders, a purpose and the profiles with their images,
nothing else. Archi opens it, and Archi saves it again byte for byte (`archi_resaves_every_pack_unchanged`
in `crates/strata-core/tests/oracle.rs`). Ids are hashes of the pack and kind names, images are
named after their bytes and the ZIP entries are dated 2026-01-01, so a build is reproducible.

```sh
scripts/build-packs   # writes every presets/packs/<pack>.archimate, then tests them
```

`cargo test` fails when a built pack is out of date with its manifest or icons
(`built_packs_are_up_to_date` in `crates/strata-core/tests/packs.rs`). The same tests check that
`strata check` finds no error or warning in any pack, that every image is 24×24 px, and that the
manifests are well formed.

## Manifest

```json
{
  "name": "Azure",
  "description": "What the pack holds; the built model's purpose.",
  "propertyKey": "azure.resourceType",
  "iconSource": { "name": "Azure_Public_Service_Icons", "version": "V25", "url": "https://…" },
  "defaults": { "labelExpression": "${name}${if:${specialization}: «${specialization}»}" },
  "entries": [
    {
      "name": "Function App",
      "conceptType": "Node",
      "category": "Serverless",
      "icon": "function-app.png",
      "vendorIcon": "Function-Apps",
      "defaults": { "properties": [{ "key": "azure.resourceType", "value": "Microsoft.Web/sites" }] }
    }
  ]
}
```

- `name`, `conceptType`: the specialization. A name is unique, ignoring case, per type across all
  packs. The type is an ArchiMate element type other than Junction.
- `category`: the group in the import checklist.
- `icon`: a file in `icons/`. A PNG is used as is. An SVG is drawn at 24 px by the builder's own
  rasterizer (`crates/strata-core/tests/packs/svg.rs`), so the build needs no browser.
- `vendorIcon`: the vendor's file name (or names) for this kind, as is or reduced
  (`Function-Apps`). Bring-your-own icons are matched by it first (see below), and
  `scripts/vendor-icons.ts` uses it to draw the bundled vendor PNGs.
- `defaults`, on the pack and on each entry: what a new element of the kind gets. `properties`
  (the pack's first, then the entry's), `fillColor` (`#rrggbb`, on the diagram object) and
  `labelExpression` (Archi's label expression, on the diagram object). An entry's `fillColor` and
  `labelExpression` replace the pack's.
- `propertyKey`: the property holding the vendor's type id. Every property in the pack's
  defaults uses this key.

Defaults are written only when an element is created from a kind, on the canvas or as the new
end of a connection. Importing a kind adds only the specialization and its image.

## Mapping rule

Every pack maps a service to an ArchiMate type with the rule in PLAN.md (section 7, Presets): a
specialization names a thing you provision, so it sits on a structure type.

| What it is | Type |
|---|---|
| A resource you provision that runs or holds something | Node |
| Software that runs on a resource | System Software |
| A network or network segment | Communication Network |
| A link between two networks | Path |
| An endpoint others call | Technology Interface |
| What gets deployed or stored | Artifact |
| A grouping with no behaviour of its own | Grouping |

What the resource offers (a Technology Service) belongs to the user's model, realized by the
Node. Groupings get a light fill in the vendor's colour; other kinds keep the layer colour.

## Vendor type ids

Each vendor pack has one property key. Its value lines a strata model up with models made by
community sync scripts ([archi-aws](https://github.com/MaksimAniskov/archi-aws),
[archi-azure-sync](https://github.com/swidz/archi-azure-sync)).

| Pack | Key | Value |
|---|---|---|
| Azure | `azure.resourceType` | The ARM resource type (`Microsoft.Web/sites`) |
| AWS | `aws.resourceType` | The CloudFormation resource type (`AWS::Lambda::Function`) |
| Google Cloud | `gcp.resourceType` | The Cloud Asset Inventory type (`run.googleapis.com/Service`) |
| Kubernetes | `kubernetes.kind` | The object's kind (`Deployment`) |
| Generic | none | |

A kind with no vendor type (a region, a container image, a template) has no property.

## Icons

All icons are 24×24 px PNGs in the built pack, so they look right in Archi, which draws an image
at its pixel size.

| Pack | Icons |
|---|---|
| Azure | Microsoft's Azure architecture icons, resized. Three kinds with no Microsoft icon are strata-drawn. |
| AWS | AWS Architecture Icons, resized. One kind with no AWS icon is strata-drawn. |
| Google Cloud | strata-drawn. Google's icons are not bundled; bring your own. |
| Kubernetes | The Kubernetes Icons Set, resized. Kinds with no official icon are strata-drawn. |
| Generic | strata-drawn. |

Vendor icons are unmodified except for resizing: drawn at 24 px with the aspect ratio kept and
centred, with no recolouring, cropping or flipping. `scripts/vendor-icons.ts` draws them from the
vendor's package, unzipped, with the same code the app uses for icons you bring
(`web/src/packIcons.ts`). The vendor packages are not kept in the repository.

```sh
node scripts/vendor-icons.ts azure ~/Downloads/Azure_Public_Service_Icons
scripts/build-packs
```

| Pack | Package | Version |
|---|---|---|
| Azure | Azure_Public_Service_Icons ([download](https://learn.microsoft.com/en-us/azure/architecture/icons/)) | V25 (`Azure_Public_Service_Icons_V25.zip`) |
| AWS | AWS Architecture Icons ([download](https://aws.amazon.com/architecture/icons/)) | `Icon-package_07312026` |
| Kubernetes | [kubernetes/community](https://github.com/kubernetes/community/tree/master/icons) `icons/svg`, unlabeled | commit `1b20e8f66c13f35a59b690958610bdcac51ae93a` |

strata-drawn icons are monoline SVGs on a 24 px grid: a 1.5 px stroke with round caps and joins,
no fill except small dots, in the layer colour (technology green `#2f9e5a`; slate `#64748b` for
Groupings). They are simple outlines of the thing (a database cylinder, a cloud, a hexagon),
not imitations of vendor logos.

## Bring your own icons

The import dialog (⌘K › "Import specializations…", then a pack) takes a vendor's icon set as you
downloaded it: "Icons from a folder…" (the unzipped folder) or "Icons from a ZIP…" (the ZIP as
is). The icons are drawn at 24 px and used for this session: in the dock, the picker, and for
the specializations created or imported. strata never sends or stores them elsewhere.

A file matches a kind when its name, reduced, equals one of the kind's keys, tried in order: each
`vendorIcon`, then the `icon` file's name, then the kind's name. Reducing a name drops the folder,
the extension, Azure's numbering (`10029-icon-service-`), AWS's `Arch_` and `Res_` prefixes and
size suffixes (`_32`, `_48_Dark`, `@5x`), Google's `-512-color-rgb`, then keeps only lower-case
letters and digits. `10029-icon-service-Function-Apps.svg` gives `functionapps`. Among several
matches strata takes an SVG before a raster image, a light variant before a dark one, and the
size nearest 32 px.

## Vendor icon licences

The Azure, AWS and Kubernetes icons in these packs are **not covered by strata's MIT licence**.
They stay under their owners' terms, quoted below; using them outside architecture diagrams may
need the owner's permission. The terms were read on 2026-12-04 and are re-checked before a
release that adds or updates a pack. This is not legal advice.

**Microsoft Azure.** Microsoft Azure icons © Microsoft Corporation. Azure is a trademark of the
Microsoft group of companies. From [Azure architecture icons](https://learn.microsoft.com/en-us/azure/architecture/icons/):

> Microsoft permits the use of these icons in architectural diagrams, training materials, or
> documentation. You can copy, distribute, and display the icons only for the permitted use
> unless granted explicit permission by Microsoft.

**Amazon Web Services.** Amazon Web Services, AWS and the related icons are trademarks of
Amazon.com, Inc. or its affiliates. From [AWS Architecture Icons](https://aws.amazon.com/architecture/icons/):

> We allow customers and partners to use these toolkits and assets to create architecture
> diagrams.

The [AWS Site Terms](https://aws.amazon.com/terms/) otherwise forbid downloading or modifying
site content without AWS's express written consent.

**Kubernetes.** Kubernetes icons from the Kubernetes Icons Set by The Kubernetes Authors
(https://github.com/kubernetes/community/tree/master/icons), licensed under CC BY 4.0
(https://creativecommons.org/licenses/by/4.0/). Resized and converted to PNG. Kubernetes is a
registered trademark of The Linux Foundation.

**Google Cloud.** Google publishes its icons with no licence, and its brand features need
Google's approval ([icons](https://cloud.google.com/icons), [terms](https://policies.google.com/terms)),
so they are not bundled. The Google Cloud pack's icons are strata-drawn; bring Google's set
yourself.

strata-drawn icons are part of strata and under its MIT licence. Decision 13 of 2026-12-04 in
PLAN.md records this choice.

## Catalogue

The manifests are the source; these tables list the kinds. "Icon" says whose icon a kind has.

### Azure (42)

| Name | Type | Category | `azure.resourceType` | Icon |
|---|---|---|---|---|
| Virtual Machine | Node | Compute | `Microsoft.Compute/virtualMachines` | Azure |
| Virtual Machine Scale Set | Node | Compute | `Microsoft.Compute/virtualMachineScaleSets` | Azure |
| App Service | Node | Compute | `Microsoft.Web/sites` | Azure |
| AKS Cluster | Node | Containers | `Microsoft.ContainerService/managedClusters` | Azure |
| Container App | Node | Containers | `Microsoft.App/containerApps` | Azure |
| Container Instances | Node | Containers | `Microsoft.ContainerInstance/containerGroups` | Azure |
| Container Registry | Node | Containers | `Microsoft.ContainerRegistry/registries` | Azure |
| Function App | Node | Serverless | `Microsoft.Web/sites` | Azure |
| Logic App | Node | Serverless | `Microsoft.Logic/workflows` | Azure |
| Azure SQL Database | Node | Data | `Microsoft.Sql/servers/databases` | Azure |
| Azure Cosmos DB | Node | Data | `Microsoft.DocumentDB/databaseAccounts` | Azure |
| Azure Database for PostgreSQL | Node | Data | `Microsoft.DBforPostgreSQL/flexibleServers` | Azure |
| Azure Cache for Redis | Node | Data | `Microsoft.Cache/redis` | Azure |
| Storage Account | Node | Data | `Microsoft.Storage/storageAccounts` | Azure |
| Stream Analytics Job | Node | Data | `Microsoft.StreamAnalytics/streamingjobs` | Azure |
| Service Bus | Node | Messaging | `Microsoft.ServiceBus/namespaces` | Azure |
| Event Hubs | Node | Messaging | `Microsoft.EventHub/namespaces` | Azure |
| Event Grid Topic | Node | Messaging | `Microsoft.EventGrid/topics` | Azure |
| API Management | Node | Messaging | `Microsoft.ApiManagement/service` | Azure |
| Front Door | Node | Networking | `Microsoft.Cdn/profiles` | Azure |
| Application Gateway | Node | Networking | `Microsoft.Network/applicationGateways` | Azure |
| Azure Load Balancer | Node | Networking | `Microsoft.Network/loadBalancers` | Azure |
| Azure Firewall | Node | Networking | `Microsoft.Network/azureFirewalls` | Azure |
| Virtual Network | Communication Network | Networking | `Microsoft.Network/virtualNetworks` | Azure |
| Azure Subnet | Communication Network | Networking | `Microsoft.Network/virtualNetworks/subnets` | Azure |
| VNet Peering | Path | Networking | `Microsoft.Network/virtualNetworks/virtualNetworkPeerings` | Azure |
| VPN Gateway Connection | Path | Networking | `Microsoft.Network/connections` | Azure |
| ExpressRoute Circuit | Path | Networking | `Microsoft.Network/expressRouteCircuits` | Azure |
| Private Endpoint | Technology Interface | Networking | `Microsoft.Network/privateEndpoints` | Azure |
| Public IP Address | Technology Interface | Networking | `Microsoft.Network/publicIPAddresses` | Azure |
| Key Vault | Node | Identity | `Microsoft.KeyVault/vaults` | Azure |
| Managed Identity | Node | Identity | `Microsoft.ManagedIdentity/userAssignedIdentities` | Azure |
| Log Analytics Workspace | Node | Monitoring | `Microsoft.OperationalInsights/workspaces` | Azure |
| Application Insights | Node | Monitoring | `Microsoft.Insights/components` | Azure |
| SQL Server Engine | System Software | Software | — | Azure |
| VM Image | System Software | Software | `Microsoft.Compute/images` | Azure |
| Azure Container Image | Artifact | Deployment | — | strata |
| Function Package | Artifact | Deployment | — | strata |
| ARM/Bicep Template | Artifact | Deployment | — | Azure |
| Azure Subscription | Grouping | Organization | `Microsoft.Resources/subscriptions` | Azure |
| Resource Group | Grouping | Organization | `Microsoft.Resources/resourceGroups` | Azure |
| Azure Region | Grouping | Organization | — | strata |

### AWS (41)

| Name | Type | Category | `aws.resourceType` | Icon |
|---|---|---|---|---|
| EC2 Instance | Node | Compute | `AWS::EC2::Instance` | AWS |
| Auto Scaling Group | Node | Compute | `AWS::AutoScaling::AutoScalingGroup` | AWS |
| Elastic Beanstalk Environment | Node | Compute | `AWS::ElasticBeanstalk::Environment` | AWS |
| EKS Cluster | Node | Containers | `AWS::EKS::Cluster` | AWS |
| ECS Cluster | Node | Containers | `AWS::ECS::Cluster` | AWS |
| ECS Service | Node | Containers | `AWS::ECS::Service` | AWS |
| ECR Repository | Node | Containers | `AWS::ECR::Repository` | AWS |
| App Runner Service | Node | Containers | `AWS::AppRunner::Service` | AWS |
| Lambda Function | Node | Serverless | `AWS::Lambda::Function` | AWS |
| Step Functions State Machine | Node | Serverless | `AWS::StepFunctions::StateMachine` | AWS |
| RDS DB Instance | Node | Data | `AWS::RDS::DBInstance` | AWS |
| Aurora DB Cluster | Node | Data | `AWS::RDS::DBCluster` | AWS |
| DynamoDB Table | Node | Data | `AWS::DynamoDB::Table` | AWS |
| ElastiCache Cluster | Node | Data | `AWS::ElastiCache::CacheCluster` | AWS |
| S3 Bucket | Node | Data | `AWS::S3::Bucket` | AWS |
| EFS File System | Node | Data | `AWS::EFS::FileSystem` | AWS |
| SQS Queue | Node | Messaging | `AWS::SQS::Queue` | AWS |
| SNS Topic | Node | Messaging | `AWS::SNS::Topic` | AWS |
| EventBridge Event Bus | Node | Messaging | `AWS::Events::EventBus` | AWS |
| Kinesis Data Stream | Node | Messaging | `AWS::Kinesis::Stream` | AWS |
| Amazon API Gateway | Node | Messaging | `AWS::ApiGateway::RestApi` | AWS |
| CloudFront Distribution | Node | Networking | `AWS::CloudFront::Distribution` | AWS |
| Application Load Balancer | Node | Networking | `AWS::ElasticLoadBalancingV2::LoadBalancer` | AWS |
| Route 53 Hosted Zone | Node | Networking | `AWS::Route53::HostedZone` | AWS |
| NAT Gateway | Node | Networking | `AWS::EC2::NatGateway` | AWS |
| VPC | Communication Network | Networking | `AWS::EC2::VPC` | AWS |
| AWS Subnet | Communication Network | Networking | `AWS::EC2::Subnet` | AWS |
| VPC Peering Connection | Path | Networking | `AWS::EC2::VPCPeeringConnection` | AWS |
| Transit Gateway Attachment | Path | Networking | `AWS::EC2::TransitGatewayAttachment` | AWS |
| Direct Connect Connection | Path | Networking | — | AWS |
| VPC Endpoint | Technology Interface | Networking | `AWS::EC2::VPCEndpoint` | AWS |
| Cognito User Pool | Node | Identity | `AWS::Cognito::UserPool` | AWS |
| Secrets Manager Secret | Node | Identity | `AWS::SecretsManager::Secret` | AWS |
| KMS Key | Node | Identity | `AWS::KMS::Key` | AWS |
| CloudWatch Log Group | Node | Monitoring | `AWS::Logs::LogGroup` | AWS |
| CloudTrail Trail | Node | Monitoring | `AWS::CloudTrail::Trail` | AWS |
| AWS Container Image | Artifact | Deployment | — | AWS |
| Lambda Deployment Package | Artifact | Deployment | — | strata |
| CloudFormation Template | Artifact | Deployment | — | AWS |
| AWS Account | Grouping | Organization | `AWS::Organizations::Account` | AWS |
| AWS Region | Grouping | Organization | — | AWS |

### Google Cloud (36)

| Name | Type | Category | `gcp.resourceType` | Icon |
|---|---|---|---|---|
| Compute Engine Instance | Node | Compute | `compute.googleapis.com/Instance` | strata |
| Managed Instance Group | Node | Compute | `compute.googleapis.com/InstanceGroupManager` | strata |
| App Engine Application | Node | Compute | `appengine.googleapis.com/Application` | strata |
| GKE Cluster | Node | Containers | `container.googleapis.com/Cluster` | strata |
| GKE Node Pool | Node | Containers | `container.googleapis.com/NodePool` | strata |
| Artifact Registry Repository | Node | Containers | `artifactregistry.googleapis.com/Repository` | strata |
| Cloud Run Service | Node | Serverless | `run.googleapis.com/Service` | strata |
| Cloud Run Job | Node | Serverless | `run.googleapis.com/Job` | strata |
| Cloud Function | Node | Serverless | `cloudfunctions.googleapis.com/Function` | strata |
| Cloud SQL Instance | Node | Data | `sqladmin.googleapis.com/Instance` | strata |
| AlloyDB Cluster | Node | Data | `alloydb.googleapis.com/Cluster` | strata |
| Firestore Database | Node | Data | `firestore.googleapis.com/Database` | strata |
| Spanner Instance | Node | Data | `spanner.googleapis.com/Instance` | strata |
| Bigtable Instance | Node | Data | `bigtableadmin.googleapis.com/Instance` | strata |
| BigQuery Dataset | Node | Data | `bigquery.googleapis.com/Dataset` | strata |
| Memorystore for Redis | Node | Data | `redis.googleapis.com/Instance` | strata |
| Cloud Storage Bucket | Node | Data | `storage.googleapis.com/Bucket` | strata |
| Pub/Sub Topic | Node | Messaging | `pubsub.googleapis.com/Topic` | strata |
| Pub/Sub Subscription | Node | Messaging | `pubsub.googleapis.com/Subscription` | strata |
| Google API Gateway | Node | Messaging | `apigateway.googleapis.com/Gateway` | strata |
| Cloud Load Balancer | Node | Networking | `compute.googleapis.com/ForwardingRule` | strata |
| Cloud DNS Zone | Node | Networking | `dns.googleapis.com/ManagedZone` | strata |
| VPC Network | Communication Network | Networking | `compute.googleapis.com/Network` | strata |
| Google Cloud Subnet | Communication Network | Networking | `compute.googleapis.com/Subnetwork` | strata |
| Google Cloud VPC Peering | Path | Networking | — | strata |
| Cloud VPN Tunnel | Path | Networking | `compute.googleapis.com/VpnTunnel` | strata |
| Cloud Interconnect Attachment | Path | Networking | `compute.googleapis.com/InterconnectAttachment` | strata |
| Private Service Connect Endpoint | Technology Interface | Networking | `compute.googleapis.com/ForwardingRule` | strata |
| Secret Manager Secret | Node | Identity | `secretmanager.googleapis.com/Secret` | strata |
| Cloud KMS Key Ring | Node | Identity | `cloudkms.googleapis.com/KeyRing` | strata |
| Cloud Logging Bucket | Node | Monitoring | `logging.googleapis.com/LogBucket` | strata |
| Google Cloud Container Image | Artifact | Deployment | `artifactregistry.googleapis.com/DockerImage` | strata |
| Terraform Module | Artifact | Deployment | — | strata |
| Google Cloud Project | Grouping | Organization | `cloudresourcemanager.googleapis.com/Project` | strata |
| Google Cloud Folder | Grouping | Organization | `cloudresourcemanager.googleapis.com/Folder` | strata |
| Google Cloud Region | Grouping | Organization | — | strata |

### Kubernetes (23)

| Name | Type | Category | `kubernetes.kind` | Icon |
|---|---|---|---|---|
| Kubernetes Cluster | Node | Cluster | — | strata |
| Kubernetes Node Pool | Node | Cluster | — | strata |
| Kubernetes Node | Node | Cluster | `Node` | Kubernetes |
| Pod | Node | Workloads | `Pod` | Kubernetes |
| Deployment | Node | Workloads | `Deployment` | Kubernetes |
| ReplicaSet | Node | Workloads | `ReplicaSet` | Kubernetes |
| StatefulSet | Node | Workloads | `StatefulSet` | Kubernetes |
| DaemonSet | Node | Workloads | `DaemonSet` | Kubernetes |
| Job | Node | Workloads | `Job` | Kubernetes |
| CronJob | Node | Workloads | `CronJob` | Kubernetes |
| Kubernetes Version | System Software | Software | — | strata |
| Ingress Controller | System Software | Software | — | strata |
| Operator | System Software | Software | — | strata |
| Kubernetes Cluster Network | Communication Network | Networking | — | strata |
| Kubernetes Service | Technology Interface | Networking | `Service` | Kubernetes |
| Ingress | Technology Interface | Networking | `Ingress` | Kubernetes |
| ConfigMap | Artifact | Config | `ConfigMap` | Kubernetes |
| Secret | Artifact | Config | `Secret` | Kubernetes |
| Helm Chart | Artifact | Config | — | strata |
| Kubernetes Manifest | Artifact | Config | — | strata |
| Persistent Volume | Node | Storage | `PersistentVolume` | Kubernetes |
| Persistent Volume Claim | Artifact | Storage | `PersistentVolumeClaim` | Kubernetes |
| Namespace | Grouping | Organization | `Namespace` | Kubernetes |

### Generic (11)

| Name | Type | Category | Icon |
|---|---|---|---|
| Web App | Node | Compute | strata |
| Worker | Node | Compute | strata |
| API | Technology Interface | Networking | strata |
| Database | Node | Data | strata |
| Cache | Node | Data | strata |
| File Store | Node | Data | strata |
| Queue | Node | Messaging | strata |
| Topic | Node | Messaging | strata |
| Identity Provider | Node | Identity | strata |
| Gateway | Node | Networking | strata |
| CDN | Node | Networking | strata |
